import { describe, expect, test } from 'bun:test'
import { encodeAbiParameters, encodeEventTopics, type TransactionReceipt } from 'viem'
import { getOnchainMandateId, mandateCreatedEvent } from './onchain'

const contractAddress = '0x9824872b93d56d43fdb9d90b184948476e3987a3' as const
const userAddress = '0x1111111111111111111111111111111111111111' as const
const agentAddress = '0x0000000000000000000000000000000000000001' as const
const policyHash = `0x${'ab'.repeat(32)}` as const

function buildMandateCreatedLog(mandateId: bigint) {
  const topics = encodeEventTopics({
    abi: [mandateCreatedEvent],
    eventName: 'MandateCreated',
    args: { mandateId, user: userAddress, agent: agentAddress },
  })

  return {
    address: contractAddress,
    topics,
    data: encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'uint64' }],
      [policyHash, BigInt(5000), BigInt(1780000000)],
    ),
    blockHash: `0x${'01'.repeat(32)}`,
    blockNumber: BigInt(1),
    logIndex: 0,
    transactionHash: `0x${'02'.repeat(32)}`,
    transactionIndex: 0,
    removed: false,
  }
}

function buildReceipt(logs: unknown[]): TransactionReceipt {
  return { logs } as unknown as TransactionReceipt
}

describe('getOnchainMandateId', () => {
  test('parses the on-chain mandate id from the MandateCreated log', () => {
    const receipt = buildReceipt([buildMandateCreatedLog(BigInt(42))])

    expect(getOnchainMandateId(receipt, 7)).toBe(42)
  })

  test('parses the on-chain id even when it differs from the draft id', () => {
    const receipt = buildReceipt([buildMandateCreatedLog(BigInt(1337))])

    expect(getOnchainMandateId(receipt, 1)).toBe(1337)
  })

  test('falls back to the draft id when the receipt is undefined', () => {
    expect(getOnchainMandateId(undefined, 7)).toBe(7)
  })

  test('falls back to the draft id when the receipt has no logs', () => {
    expect(getOnchainMandateId(buildReceipt([]), 7)).toBe(7)
  })

  test('falls back to the draft id when no MandateCreated log is present', () => {
    const unrelatedLog = {
      address: contractAddress,
      topics: [`0x${'ff'.repeat(32)}`],
      data: '0x',
      blockHash: `0x${'01'.repeat(32)}`,
      blockNumber: BigInt(1),
      logIndex: 0,
      transactionHash: `0x${'02'.repeat(32)}`,
      transactionIndex: 0,
      removed: false,
    }

    expect(getOnchainMandateId(buildReceipt([unrelatedLog]), 7)).toBe(7)
  })
})
