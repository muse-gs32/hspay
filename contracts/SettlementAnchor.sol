// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title SettlementAnchor — on-chain receipt for HSPay A2A settlements.
/// @notice Demo contract for the HSK Chain Horizon hackathon (Track 2).
/// It records a tamper-evident anchor for a completed HSP payment:
/// the hash of the Cart Mandate, the payment request id, the two
/// counterparties, the USD amount and the token used. Anyone may anchor
/// (no owner) — this is a demo, not a custody or escrow contract.
/// It never moves funds and never verifies signatures; the payment
/// itself is executed by the HSP gateway, this contract only anchors
/// the receipt so a third party can verify a settlement happened.
contract SettlementAnchor {
    struct Anchor {
        bytes32 cartHash;
        string paymentRequestId;
        address payer;
        address payee;
        uint256 amountUsd; // USD with 2 decimals, e.g. 1250 = $12.50
        address token;
        uint256 anchoredAt;
    }

    event SettlementAnchored(
        bytes32 indexed cartHash,
        string paymentRequestId,
        address indexed payer,
        address indexed payee,
        uint256 amountUsd,
        address token,
        uint256 anchoredAt
    );

    mapping(bytes32 => Anchor) private anchors;

    /// @notice Record a settlement anchor. Reverts if this cartHash was anchored before.
    function anchorSettlement(
        bytes32 cartHash,
        string calldata paymentRequestId,
        address payer,
        address payee,
        uint256 amountUsd,
        address token
    ) external {
        require(cartHash != bytes32(0), "empty cart hash");
        require(payer != address(0) && payee != address(0), "zero address");
        require(amountUsd > 0, "zero amount");
        require(anchors[cartHash].anchoredAt == 0, "already anchored");
        require(bytes(paymentRequestId).length > 0, "empty request id");

        Anchor memory a = Anchor({
            cartHash: cartHash,
            paymentRequestId: paymentRequestId,
            payer: payer,
            payee: payee,
            amountUsd: amountUsd,
            token: token,
            anchoredAt: block.timestamp
        });
        anchors[cartHash] = a;
        emit SettlementAnchored(
            cartHash,
            paymentRequestId,
            payer,
            payee,
            amountUsd,
            token,
            block.timestamp
        );
    }

    /// @notice Look up an anchor by its cart hash. Returns anchoredAt == 0 if none.
    function getAnchor(bytes32 cartHash) external view returns (Anchor memory) {
        return anchors[cartHash];
    }
}
