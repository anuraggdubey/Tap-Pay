param(
  [switch]$Initialize,
  [switch]$CertificateOnly,
  [string]$UnsignedApk = 'android/app/build/outputs/apk/release/app-release-unsigned.apk',
  [string]$OutputApk = '.scratchpad/tappay-devnet-wallet.apk'
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This local signing identity uses Windows user-bound DPAPI.' }
$repoRoot = Split-Path -Parent $PSScriptRoot
$privateDir = Join-Path $repoRoot '.secrets/release-signing'
$keystore = Join-Path $privateDir 'tappay-release.p12'
$passwordFile = Join-Path $privateDir 'password.dpapi'
$aliasName = 'tappay'
if ($Initialize) {
  if ((Test-Path -LiteralPath $keystore) -or (Test-Path -LiteralPath $passwordFile)) { throw 'A signing identity already exists. It will not be overwritten.' }
  New-Item -ItemType Directory -Path $privateDir -Force | Out-Null
  $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $directoryAcl = [Security.AccessControl.DirectorySecurity]::new()
  $directoryAcl.SetOwner($ownerSid)
  $directoryAcl.SetAccessRuleProtection($true, $false)
  foreach ($sid in @($ownerSid, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $directoryAcl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $privateDir -AclObject $directoryAcl
  $entropy = [byte[]]::new(48)
  [Security.Cryptography.RandomNumberGenerator]::Fill($entropy)
  $newPassword = [Convert]::ToBase64String($entropy)
  [Array]::Clear($entropy, 0, $entropy.Length)
  $env:TAPPAY_LOCAL_SIGNING_PASSWORD = $newPassword
  try {
    $protectedPassword = ConvertTo-SecureString $newPassword -AsPlainText -Force
    $protectedPassword | ConvertFrom-SecureString | Set-Content -LiteralPath $passwordFile
    & keytool -genkeypair -keystore $keystore -storetype PKCS12 -storepass:env TAPPAY_LOCAL_SIGNING_PASSWORD -keypass:env TAPPAY_LOCAL_SIGNING_PASSWORD -alias $aliasName -keyalg RSA -keysize 4096 -validity 10000 -dname 'CN=TapPay Android'
    if ($LASTEXITCODE -ne 0) { throw 'Signing identity creation failed. Inspect local signing files before retrying.' }
  } finally { $newPassword = $null; $env:TAPPAY_LOCAL_SIGNING_PASSWORD = $null }
}
if (!(Test-Path -LiteralPath $keystore) -or !(Test-Path -LiteralPath $passwordFile)) { throw 'No local identity. Use -Initialize once, then back up the signing identity securely.' }
$securePassword = (Get-Content -LiteralPath $passwordFile -Raw).Trim() | ConvertTo-SecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:TAPPAY_LOCAL_SIGNING_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  $publicCert = Join-Path $repoRoot '.scratchpad/tappay-release-cert.der'
  & keytool -exportcert -keystore $keystore -storepass:env TAPPAY_LOCAL_SIGNING_PASSWORD -alias $aliasName -file $publicCert
  if ($LASTEXITCODE -ne 0) { throw 'Could not export the public signing certificate.' }
  $certHash = (Get-FileHash -LiteralPath $publicCert -Algorithm SHA256).Hash
  $fingerprint = ($certHash -split '(.{2})' | Where-Object { $_ }) -join ':'
  $result = [ordered]@{ certificateSha256 = $fingerprint; keyAlias = $aliasName; protectedIdentity = '.secrets/release-signing'; protection = 'Windows current-user DPAPI and owner/SYSTEM directory ACL'; portableBackupConfirmed = $false }
  if (!$CertificateOnly) {
    $inputPath = (Resolve-Path -LiteralPath (Join-Path $repoRoot $UnsignedApk)).Path
    $outputPath = [IO.Path]::GetFullPath((Join-Path $repoRoot $OutputApk))
    $buildTools = Join-Path $env:LOCALAPPDATA 'Android/Sdk/build-tools/36.0.0'
    $alignedApk = Join-Path $repoRoot '.scratchpad/tappay-release-aligned.apk'
    & (Join-Path $buildTools 'zipalign.exe') -p -f 4 $inputPath $alignedApk
    if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed.' }
    & (Join-Path $buildTools 'apksigner.bat') sign --ks $keystore --ks-key-alias $aliasName --ks-pass env:TAPPAY_LOCAL_SIGNING_PASSWORD --key-pass env:TAPPAY_LOCAL_SIGNING_PASSWORD --out $outputPath $alignedApk
    if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }
    & (Join-Path $buildTools 'apksigner.bat') verify --verbose $outputPath
    if ($LASTEXITCODE -ne 0) { throw 'Signed APK verification failed.' }
    $result.apk = $outputPath
    $result.apkSha256 = (Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $repoRoot '.scratchpad/signing-public.json')
  $result | ConvertTo-Json
} finally {
  $env:TAPPAY_LOCAL_SIGNING_PASSWORD = $null
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
}
