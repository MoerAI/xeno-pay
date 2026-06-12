import { createPublicClient, createWalletClient, fallback, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mantleSepoliaTestnet } from 'viem/chains';
import { env } from './env.ts';

const transport = fallback([
  http('https://rpc.sepolia.mantle.xyz'),
  http('https://mantle-sepolia.drpc.org'),
  http('https://rpc.ankr.com/mantle_sepolia'),
]);

export const publicClient = createPublicClient({
  chain: mantleSepoliaTestnet,
  transport,
});

export const walletClient = env.EXECUTOR_PRIVATE_KEY
  ? createWalletClient({
      account: privateKeyToAccount(env.EXECUTOR_PRIVATE_KEY),
      chain: mantleSepoliaTestnet,
      transport,
    })
  : null;

export const executorAddress = env.EXECUTOR_ADDRESS;
