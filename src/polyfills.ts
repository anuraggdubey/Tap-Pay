import 'react-native-url-polyfill/auto';
import 'fast-text-encoding';
import {Buffer} from 'buffer';
(globalThis as unknown as {Buffer: typeof Buffer}).Buffer = Buffer;
