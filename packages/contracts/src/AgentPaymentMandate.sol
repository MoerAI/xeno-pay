// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

contract AgentPaymentMandate {
    enum MandateStatus {
        None,
        Active,
        Spent,
        Revoked,
        Expired,
        Failed
    }

    struct Mandate {
        address user;
        address agent;
        address executor;
        bytes32 policyHash;
        bytes32 paymentRefHash;
        uint256 maxAmount;
        uint64 expiresAt;
        uint64 createdAt;
        MandateStatus status;
    }

    error NotExecutor();
    error NotUser();
    error NotActive();
    error AmountExceedsMandate();
    error MandateExpired();
    error InvalidParameters();

    event MandateCreated(
        uint256 indexed mandateId,
        address indexed user,
        address indexed agent,
        bytes32 policyHash,
        uint256 maxAmount,
        uint64 expiresAt
    );
    event MandateRevoked(uint256 indexed mandateId);
    event MandateSpent(uint256 indexed mandateId, bytes32 receiptHash, uint256 actualAmount);
    event MandateFailed(uint256 indexed mandateId, bytes32 failureHash);

    uint256 public nextMandateId;
    mapping(uint256 => Mandate) public mandates;

    function createMandate(
        address agent,
        address executor,
        bytes32 policyHash,
        bytes32 paymentRefHash,
        uint256 maxAmount,
        uint64 expiresAt
    ) external returns (uint256 mandateId) {
        if (expiresAt <= block.timestamp || maxAmount == 0) {
            revert InvalidParameters();
        }

        mandateId = ++nextMandateId;
        mandates[mandateId] = Mandate({
            user: msg.sender,
            agent: agent,
            executor: executor,
            policyHash: policyHash,
            paymentRefHash: paymentRefHash,
            maxAmount: maxAmount,
            expiresAt: expiresAt,
            createdAt: uint64(block.timestamp),
            status: MandateStatus.Active
        });

        emit MandateCreated(mandateId, msg.sender, agent, policyHash, maxAmount, expiresAt);
    }

    function revokeMandate(uint256 mandateId) external {
        Mandate storage mandate = mandates[mandateId];

        if (msg.sender != mandate.user) {
            revert NotUser();
        }
        if (mandate.status != MandateStatus.Active) {
            revert NotActive();
        }

        mandate.status = MandateStatus.Revoked;
        emit MandateRevoked(mandateId);
    }

    function markSpent(uint256 mandateId, bytes32 receiptHash, uint256 actualAmount) external {
        Mandate storage mandate = mandates[mandateId];

        if (msg.sender != mandate.executor) {
            revert NotExecutor();
        }
        if (mandate.status != MandateStatus.Active) {
            revert NotActive();
        }
        if (actualAmount > mandate.maxAmount) {
            revert AmountExceedsMandate();
        }
        if (block.timestamp > mandate.expiresAt) {
            revert MandateExpired();
        }

        mandate.status = MandateStatus.Spent;
        emit MandateSpent(mandateId, receiptHash, actualAmount);
    }

    function markFailed(uint256 mandateId, bytes32 failureHash) external {
        Mandate storage mandate = mandates[mandateId];

        if (msg.sender != mandate.executor) {
            revert NotExecutor();
        }
        if (mandate.status != MandateStatus.Active) {
            revert NotActive();
        }

        mandate.status = MandateStatus.Failed;
        emit MandateFailed(mandateId, failureHash);
    }

    function isExecutable(uint256 mandateId, address agent, uint256 amount, bytes32 policyHash)
        external
        view
        returns (bool)
    {
        Mandate storage mandate = mandates[mandateId];

        return mandate.status == MandateStatus.Active && mandate.agent == agent && amount <= mandate.maxAmount
            && block.timestamp <= mandate.expiresAt && mandate.policyHash == policyHash;
    }
}
