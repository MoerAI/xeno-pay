// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import {Test} from "forge-std/Test.sol";
import {AgentPaymentMandate} from "../src/AgentPaymentMandate.sol";

contract AgentPaymentMandateTest is Test {
    AgentPaymentMandate private registry;

    address private user = makeAddr("user");
    address private agent = makeAddr("agent");
    address private executor = makeAddr("executor");
    address private stranger = makeAddr("stranger");

    bytes32 private constant POLICY_HASH = keccak256("policy");
    bytes32 private constant PAYMENT_REF_HASH = keccak256("payment-ref");
    bytes32 private constant RECEIPT_HASH = keccak256("receipt");
    bytes32 private constant FAILURE_HASH = keccak256("failure");
    uint256 private constant MAX_AMOUNT = 100e6;
    uint256 private constant START_TIME = 1_700_000_000;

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

    function setUp() public {
        registry = new AgentPaymentMandate();
        vm.warp(START_TIME);
    }

    function test_CreateMandate_Success() public {
        uint64 expiresAt = _defaultExpiresAt();

        vm.expectEmit(true, true, true, true);
        emit MandateCreated(1, user, agent, POLICY_HASH, MAX_AMOUNT, expiresAt);

        vm.prank(user);
        uint256 mandateId =
            registry.createMandate(agent, executor, POLICY_HASH, PAYMENT_REF_HASH, MAX_AMOUNT, expiresAt);

        (
            address storedUser,
            address storedAgent,
            address storedExecutor,
            bytes32 storedPolicyHash,
            bytes32 storedPaymentRefHash,
            uint256 storedMaxAmount,
            uint64 storedExpiresAt,
            uint64 storedCreatedAt,
            AgentPaymentMandate.MandateStatus status
        ) = registry.mandates(mandateId);

        assertEq(mandateId, 1);
        assertEq(registry.nextMandateId(), 1);
        assertEq(storedUser, user);
        assertEq(storedAgent, agent);
        assertEq(storedExecutor, executor);
        assertEq(storedPolicyHash, POLICY_HASH);
        assertEq(storedPaymentRefHash, PAYMENT_REF_HASH);
        assertEq(storedMaxAmount, MAX_AMOUNT);
        assertEq(storedExpiresAt, expiresAt);
        assertEq(storedCreatedAt, uint64(block.timestamp));
        assertEq(uint256(status), uint256(AgentPaymentMandate.MandateStatus.Active));
    }

    function test_CreateMandate_IncrementId() public {
        uint256 firstMandateId = _createDefaultMandate();
        uint256 secondMandateId = _createDefaultMandate();

        assertEq(firstMandateId, 1);
        assertEq(secondMandateId, 2);
        assertEq(registry.nextMandateId(), 2);
    }

    function test_CreateMandate_RevertWhen_ExpiryInPast() public {
        uint64 expiresAt = uint64(block.timestamp - 1);

        vm.expectRevert(AgentPaymentMandate.InvalidParameters.selector);
        vm.prank(user);
        registry.createMandate(agent, executor, POLICY_HASH, PAYMENT_REF_HASH, MAX_AMOUNT, expiresAt);
    }

    function test_CreateMandate_RevertWhen_ZeroAmount() public {
        vm.expectRevert(AgentPaymentMandate.InvalidParameters.selector);
        vm.prank(user);
        registry.createMandate(agent, executor, POLICY_HASH, PAYMENT_REF_HASH, 0, _defaultExpiresAt());
    }

    function test_RevokeMandate_ByUser() public {
        uint256 mandateId = _createDefaultMandate();

        vm.expectEmit(true, true, true, true);
        emit MandateRevoked(mandateId);

        vm.prank(user);
        registry.revokeMandate(mandateId);

        assertEq(uint256(_statusOf(mandateId)), uint256(AgentPaymentMandate.MandateStatus.Revoked));
    }

    function test_RevokeMandate_RevertWhen_NotUser() public {
        uint256 mandateId = _createDefaultMandate();

        vm.expectRevert(AgentPaymentMandate.NotUser.selector);
        vm.prank(stranger);
        registry.revokeMandate(mandateId);
    }

    function test_MarkSpent_HappyPath() public {
        uint256 mandateId = _createDefaultMandate();
        uint256 actualAmount = MAX_AMOUNT - 1;

        vm.expectEmit(true, true, true, true);
        emit MandateSpent(mandateId, RECEIPT_HASH, actualAmount);

        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, actualAmount);

        assertEq(uint256(_statusOf(mandateId)), uint256(AgentPaymentMandate.MandateStatus.Spent));
    }

    function test_RevertWhen_MarkSpentTwice() public {
        uint256 mandateId = _createDefaultMandate();

        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT);

        vm.expectRevert(AgentPaymentMandate.NotActive.selector);
        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT);
    }

    function test_MarkSpent_RevertWhen_AmountExceeds() public {
        uint256 mandateId = _createDefaultMandate();

        vm.expectRevert(AgentPaymentMandate.AmountExceedsMandate.selector);
        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT + 1);
    }

    function test_MarkSpent_RevertWhen_Expired() public {
        uint256 mandateId = _createDefaultMandate();
        uint64 expiresAt = _expiresAtOf(mandateId);
        vm.warp(uint256(expiresAt) + 1);

        vm.expectRevert(AgentPaymentMandate.MandateExpired.selector);
        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT);
    }

    function test_MarkSpent_RevertWhen_NotExecutor() public {
        uint256 mandateId = _createDefaultMandate();

        vm.expectRevert(AgentPaymentMandate.NotExecutor.selector);
        vm.prank(stranger);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT);
    }

    function test_MarkFailed_ThenMarkSpent_Reverts() public {
        uint256 mandateId = _createDefaultMandate();

        vm.expectEmit(true, true, true, true);
        emit MandateFailed(mandateId, FAILURE_HASH);

        vm.prank(executor);
        registry.markFailed(mandateId, FAILURE_HASH);

        assertEq(uint256(_statusOf(mandateId)), uint256(AgentPaymentMandate.MandateStatus.Failed));

        vm.expectRevert(AgentPaymentMandate.NotActive.selector);
        vm.prank(executor);
        registry.markSpent(mandateId, RECEIPT_HASH, MAX_AMOUNT);
    }

    function test_IsExecutable_TruthTable() public {
        uint256 activeMandateId = _createDefaultMandate();

        assertTrue(registry.isExecutable(activeMandateId, agent, MAX_AMOUNT, POLICY_HASH));
        assertFalse(registry.isExecutable(activeMandateId, stranger, MAX_AMOUNT, POLICY_HASH));
        assertFalse(registry.isExecutable(activeMandateId, agent, MAX_AMOUNT + 1, POLICY_HASH));
        assertFalse(registry.isExecutable(activeMandateId, agent, MAX_AMOUNT, keccak256("wrong-policy")));
        assertEq(uint256(_statusOf(activeMandateId)), uint256(AgentPaymentMandate.MandateStatus.Active));

        vm.warp(uint256(_expiresAtOf(activeMandateId)) + 1);
        assertFalse(registry.isExecutable(activeMandateId, agent, MAX_AMOUNT, POLICY_HASH));

        uint256 spentMandateId = _createDefaultMandate();
        vm.prank(executor);
        registry.markSpent(spentMandateId, RECEIPT_HASH, MAX_AMOUNT);
        assertFalse(registry.isExecutable(spentMandateId, agent, MAX_AMOUNT, POLICY_HASH));
    }

    function _createDefaultMandate() private returns (uint256 mandateId) {
        vm.prank(user);
        mandateId =
            registry.createMandate(agent, executor, POLICY_HASH, PAYMENT_REF_HASH, MAX_AMOUNT, _defaultExpiresAt());
    }

    function _defaultExpiresAt() private view returns (uint64) {
        return uint64(block.timestamp + 1 days);
    }

    function _statusOf(uint256 mandateId) private view returns (AgentPaymentMandate.MandateStatus status) {
        (,,,,,,,, status) = registry.mandates(mandateId);
    }

    function _expiresAtOf(uint256 mandateId) private view returns (uint64 expiresAt) {
        (,,,,,, expiresAt,,) = registry.mandates(mandateId);
    }
}
