const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const path = require('path');
const base = getDefaultConfig(__dirname);
// Server builds, local keys, the landing site and generated scaffold are not mobile sources.
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const root = escape(path.resolve(__dirname)).replaceAll('\\\\', '[/\\\\]');
const excluded = new RegExp(`${root}[/\\\\](?:backend|supabase|web|docs|onchain|\\.scratchpad|\\.secrets)[/\\\\]`);
module.exports = mergeConfig(base, {resolver: {blockList: [...(Array.isArray(base.resolver.blockList) ? base.resolver.blockList : base.resolver.blockList ? [base.resolver.blockList] : []), excluded]}});
