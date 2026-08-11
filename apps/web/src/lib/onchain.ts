import { parseEventLogs, type TransactionReceipt } from 'viem'

// Mirrors AgentPaymentMandate.sol — MandateCreated is emitted by createMandate()
// with the contract-global mandate id (++nextMandateId), which is NOT guaranteed
// to match the server-side draft id.
export const mandateCreatedEvent = {
  type: 'event',
  name: 'MandateCreated',
  inputs: [
    { name: 'mandateId', type: 'uint256', indexed: true },
    { name: 'user', type: 'address', indexed: true },
    { name: 'agent', type: 'address', indexed: true },
    { name: 'policyHash', type: 'bytes32', indexed: false },
    { name: 'maxAmount', type: 'uint256', indexed: false },
    { name: 'expiresAt', type: 'uint64', indexed: false },
  ],
} as const

export function getOnchainMandateId(receipt: TransactionReceipt | undefined, fallbackId: number): number {
  if (!receipt?.logs.length) return fallbackId

  const [created] = parseEventLogs({
    abi: [mandateCreatedEvent],
    eventName: 'MandateCreated',
    logs: receipt.logs,
    strict: false,
  })

  const mandateId = created?.args.mandateId
  return mandateId === undefined ? fallbackId : Number(mandateId)
}
