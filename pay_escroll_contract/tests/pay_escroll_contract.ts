import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PayEscrollContract } from "../target/types/pay_escroll_contract";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { keccak256 } from "js-sha3";
import { assert } from "chai";
import * as fs from "fs";

// Blink URL generator
const BLINKS_BASE_URL = process.env.BLINKS_URL || "http://localhost:3001";
const generateBlinkUrl = (requestId: number[], amountSol: number): string => {
  const requestIdBase64 = Buffer.from(requestId).toString("base64");
  const actionUrl = `${BLINKS_BASE_URL}/api/pay/${encodeURIComponent(requestIdBase64)}?amount=${amountSol}`;
  return `https://dial.to/?action=${encodeURIComponent(actionUrl)}`;
};

describe("pay_escroll_contract", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const program = anchor.workspace.payEscrollContract as Program<PayEscrollContract>;
  const provider = anchor.getProvider() as anchor.AnchorProvider;

  const loadKeypair = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, "utf-8"))));
  const payer = loadKeypair("./tests/payer.json");
  const receiver = loadKeypair("./tests/receiver.json");

  const generateRequestId = () => Keypair.generate().publicKey.toBytes().slice(0, 32);
  const hashSecret = (secret: Buffer) => Buffer.from(keccak256.arrayBuffer(secret));
  const getEscrowPda = (requestId: number[]) => PublicKey.findProgramAddressSync([Buffer.from("escrow"), Buffer.from(requestId)], program.programId)[0];

  before(async () => {
    const payerBalance = await provider.connection.getBalance(payer.publicKey);
    console.log("Payer:", payer.publicKey.toBase58(), "| Balance:", payerBalance / LAMPORTS_PER_SOL, "SOL");
    console.log("Receiver:", receiver.publicKey.toBase58());
    if (payerBalance < 1 * LAMPORTS_PER_SOL) {
      console.log("Payer needs SOL. Run: solana airdrop 2", payer.publicKey.toBase58());
    }
  });

  it("Full flow: create -> pay -> sweep -> close", async () => {
    const secret = Buffer.alloc(32); Buffer.from("my_secret_preimage_1234567890").copy(secret);
    const secretHash = hashSecret(secret);
    const requestId = Array.from(generateRequestId());
    const amount = 0.5 * LAMPORTS_PER_SOL;
    const escrowPda = getEscrowPda(requestId);
    console.log("escrowPda:", escrowPda.toBase58());
    console.log("requestId (base64):", requestId);
    await program.methods
      .createRequest(requestId, Array.from(secretHash), new anchor.BN(amount))
      .accounts({ creator: provider.wallet.publicKey, escrow: escrowPda, systemProgram: SystemProgram.programId })
      .rpc();

    const blinkUrl = generateBlinkUrl(requestId, amount / LAMPORTS_PER_SOL);
    console.log("Blink URL for payment:", blinkUrl);

    let escrow = await program.account.escrow.fetch(escrowPda);
    assert.equal(escrow.paid, false);
    assert.equal(escrow.amount.toNumber(), amount);

    const payTx = await program.methods
      .pay(requestId)
      .accounts({ payer: payer.publicKey, escrow: escrowPda, systemProgram: SystemProgram.programId })
      .signers([payer])
      .rpc();
    console.log("Paid Tx:", payTx);
    escrow = await program.account.escrow.fetch(escrowPda);
    assert.equal(escrow.paid, true);

    const balanceBefore = await provider.connection.getBalance(receiver.publicKey);
    const sweepTx = await program.methods
      .sweep(requestId, Array.from(secret))
      .accounts({ receiver: receiver.publicKey, escrow: escrowPda })
      .rpc();
    console.log("Swept Tx:", sweepTx);

    const balanceAfter = await provider.connection.getBalance(receiver.publicKey);
    assert.isAbove(balanceAfter, balanceBefore);
    console.log("Swept:", (balanceAfter - balanceBefore) / LAMPORTS_PER_SOL, "SOL");

    const closeTx = await program.methods
      .close(requestId, Array.from(secret))
      .accounts({ receiver: receiver.publicKey, escrow: escrowPda })
      .rpc();
    console.log("Closed Tx:", closeTx);

    const closed = await provider.connection.getAccountInfo(escrowPda);
    assert.isNull(closed);
    console.log("Escrow closed, rent returned");
  });

  it("Fails with invalid secret", async () => {
    const secret = Buffer.alloc(32); Buffer.from("correct_secret").copy(secret);
    const wrongSecret = Buffer.alloc(32); Buffer.from("wrong_secret").copy(wrongSecret);
    const secretHash = hashSecret(secret);
    const requestId = Array.from(generateRequestId());
    const escrowPda = getEscrowPda(requestId);

    const createTx = await program.methods
      .createRequest(requestId, Array.from(secretHash), new anchor.BN(0.1 * LAMPORTS_PER_SOL))
      .accounts({ creator: provider.wallet.publicKey, escrow: escrowPda, systemProgram: SystemProgram.programId })
      .rpc();
    console.log("Created Tx:", createTx);

    const payTx = await program.methods
      .pay(requestId)
      .accounts({ payer: payer.publicKey, escrow: escrowPda, systemProgram: SystemProgram.programId })
      .signers([payer])
      .rpc();
    console.log("Paid Tx:", payTx);

    try {
      await program.methods
        .sweep(requestId, Array.from(wrongSecret))
        .accounts({ receiver: receiver.publicKey, escrow: escrowPda })
        .rpc();
      assert.fail("Should have failed");
    } catch (e: any) {
      assert.include(e.toString(), "InvalidSecret");
    }
  });
});
