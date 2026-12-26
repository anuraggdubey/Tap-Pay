jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      text: '#111',
      textMuted: '#777',
      surfaceSolidElevated: '#eee',
    },
  }),
}));
jest.mock('react-native-vision-camera', () => ({
  Camera: Object.assign(
    (props: unknown) =>
      require('react').createElement(require('react-native').View, props),
    {
      requestCameraPermission: jest.fn().mockResolvedValue('granted'),
      getCameraPermissionStatus: jest.fn(() => 'granted'),
    },
  ),
  useCameraDevices: jest.fn(() => []),
  getCameraDevice: (devices: { position: string }[], position: string) =>
    devices.find(device => device.position === position),
  useCodeScanner: jest.fn(options => options),
}));
import React from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { Camera, useCodeScanner } from 'react-native-vision-camera';
import Scanner from '../../src/components/PaymentQrScanner';
import { accountQrPayload } from '../../src/utils/paymentQr';
import { Keypair } from '@solana/web3.js';
const address = Keypair.generate().publicKey.toBase58();
const backCamera = { id: 'back', position: 'back' };
const refreshCameraDevices = jest.fn();
beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  AppState.currentState = 'active';
  NativeModules.CameraDevices = { refreshCameraDevices };
  refreshCameraDevices.mockReset().mockResolvedValue([backCamera]);
  (Camera.requestCameraPermission as jest.Mock).mockResolvedValue('granted');
});
it('accepts one valid account QR and delivers it only once even when frames repeat', async () => {
  const onRead = jest.fn(),
    onClose = jest.fn();
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={onRead} onClose={onClose} />,
    );
  });
  const callback = (useCodeScanner as jest.Mock).mock.calls.at(-1)[0]
    .onCodeScanned;
  await act(async () => {
    callback([{ value: accountQrPayload(address) }]);
    callback([{ value: accountQrPayload(address) }]);
  });
  expect(onRead).toHaveBeenCalledTimes(1);
  expect(onRead.mock.calls[0][0].recipient).toBe(address);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => tree!.unmount());
});
it('keeps the scanner open with recovery controls when camera permission is denied', async () => {
  (Camera.requestCameraPermission as jest.Mock).mockResolvedValue('denied');
  const close = jest.fn();
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={jest.fn()} onClose={close} />,
    );
  });
  expect(close).not.toHaveBeenCalled();
  expect(refreshCameraDevices).not.toHaveBeenCalled();
  expect(JSON.stringify(tree!.toJSON())).toContain('Open camera settings');
  await act(async () => tree!.unmount());
});

it('waits for native CameraX initialization instead of trusting the empty startup snapshot', async () => {
  let finishDiscovery!: (devices: unknown[]) => void;
  refreshCameraDevices.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishDiscovery = resolve;
      }),
  );
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={jest.fn()} onClose={jest.fn()} />,
    );
  });
  expect(JSON.stringify(tree.toJSON())).toContain('Starting camera');
  expect(tree.root.findAllByType(Camera)).toHaveLength(0);
  await act(async () => {
    finishDiscovery([backCamera]);
  });
  expect(tree.root.findByType(Camera).props.device).toEqual(backCamera);
  expect(tree.root.findByType(Camera).props.isActive).toBe(true);
  await act(async () => tree.unmount());
});

it('retries a failed camera session and requests a fresh native snapshot', async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={jest.fn()} onClose={jest.fn()} />,
    );
  });
  await act(async () => {
    tree.root
      .findByType(Camera)
      .props.onError({ code: 'device/camera-in-use' });
  });
  expect(tree.root.findAllByType(Camera)).toHaveLength(0);
  const retry = tree.root.findAll(
    node =>
      node.props.accessibilityLabel === 'Retry camera' &&
      typeof node.props.onPress === 'function',
  )[0];
  await act(async () => {
    retry.props.onPress();
  });
  expect(refreshCameraDevices).toHaveBeenCalledTimes(2);
  expect(tree.root.findByType(Camera).props.isActive).toBe(true);
  await act(async () => tree.unmount());
});

it('can scan on a front-camera-only device', async () => {
  const front = { id: 'front', position: 'front' };
  refreshCameraDevices.mockResolvedValueOnce([front]);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={jest.fn()} onClose={jest.fn()} />,
    );
  });
  expect(tree.root.findByType(Camera).props.device).toEqual(front);
  await act(async () => tree.unmount());
});

it('rediscovers and remounts the camera after returning from Android settings', async () => {
  let change!: (state: string) => void;
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      change = listener;
      return { remove: jest.fn() };
    });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={jest.fn()} onClose={jest.fn()} />,
    );
  });
  const oldSessionError = tree.root.findByType(Camera).props.onError;
  await act(async () => {
    change('background');
  });
  expect(tree.root.findAllByType(Camera)).toHaveLength(0);
  await act(async () => {
    change('active');
  });
  expect(refreshCameraDevices).toHaveBeenCalledTimes(2);
  expect(tree.root.findByType(Camera).props.isActive).toBe(true);
  await act(async () => {
    oldSessionError({ code: 'session/camera-has-been-disconnected' });
  });
  expect(tree.root.findByType(Camera).props.isActive).toBe(true);
  await act(async () => tree.unmount());
});
it('ignores invalid codes instead of closing or starting a payment', async () => {
  const onRead = jest.fn();
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onRead={onRead} onClose={jest.fn()} />,
    );
  });
  const callback = (useCodeScanner as jest.Mock).mock.calls.at(-1)[0]
    .onCodeScanned;
  await act(async () => {
    callback([{ value: 'https://unrelated.example/' }]);
  });
  expect(onRead).not.toHaveBeenCalled();
  await act(async () => tree!.unmount());
});
