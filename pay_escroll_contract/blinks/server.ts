import express from "express";
import cors from "cors";
import { Connection, PublicKey, Transaction, SystemProgram, clusterApiUrl } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PayEscrollContract } from "../target/types/pay_escroll_contract";
import * as fs from "fs";

const app = express();
app.use(cors({ origin: "*", methods: ["GET", "POST", "OPTIONS"] }));
app.use(express.json());

const ACTIONS_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,Accept-Encoding,X-Action-Version,X-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version,X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": "2.2",
  "X-Blockchain-Ids": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
};

const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
const PROGRAM_ID = new PublicKey("7Swci6comTa61zyXD1MnX2otJnq36PLwjQP8iuF7ZUqj");

const idl = JSON.parse(fs.readFileSync("./target/idl/pay_escroll_contract.json", "utf-8"));
const program = new Program(idl, { connection }) as Program<PayEscrollContract>;

// GET - Returns Actions metadata
app.get("/api/pay/:requestId", (req, res) => {
  const { requestId } = req.params;
  const amountSol = req.query.amount || "0.1";
  
  res.set(ACTIONS_CORS_HEADERS).json({
    type: "action",
    icon: "https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png",
    title: "Pay Escrow Request",
    description: `Pay ${amountSol} SOL to this escrow. Funds are held securely until the receiver claims them.`,
    label: `Pay ${amountSol} SOL`,
    links: {
      actions: [
        {
          type: "transaction",
          label: `Pay ${amountSol} SOL`,
          href: `/api/pay/${requestId}?amount=${amountSol}`,
        },
      ],
    },
  });
});

// OPTIONS - CORS preflight
app.options("/api/pay/:requestId", (req, res) => {
  res.set(ACTIONS_CORS_HEADERS).status(200).end();
});

// POST - Build and return the transaction
app.post("/api/pay/:requestId", async (req, res) => {
  try {
    const { requestId } = req.params;
    const { account } = req.body;
    
    if (!account) {
      return res.status(400).json({ error: "Missing account in request body" });
    }

    const requestIdBytes = Buffer.from(requestId, "base64");
    if (requestIdBytes.length !== 32) {
      return res.status(400).json({ error: "Invalid requestId - must be 32 bytes base64 encoded" });
    }

    const [escrowPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("escrow"), requestIdBytes],
      PROGRAM_ID
    );

    const escrowInfo = await connection.getAccountInfo(escrowPda);
    if (!escrowInfo) {
      return res.status(404).json({ error: "Escrow not found" });
    }

    const escrow = program.coder.accounts.decode("escrow", escrowInfo.data);
    if (escrow.paid) {
      return res.status(400).json({ error: "Escrow already paid" });
    }

    const payer = new PublicKey(account);
    const ix = await program.methods
      .pay(Array.from(requestIdBytes))
      .accounts({
        payer,
        escrow: escrowPda,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: payer }).add(ix);

    const serializedTx = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");

    res.set(ACTIONS_CORS_HEADERS).json({
      type: "transaction",
      transaction: serializedTx,
      message: `Pay ${escrow.amount.toNumber() / 1e9} SOL to escrow`,
    });
  } catch (error: any) {
    console.error("Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// actions.json for Blinks registration
app.get("/actions.json", (req, res) => {
  res.set(ACTIONS_CORS_HEADERS).json({
    rules: [
      { pathPattern: "/api/pay/*", apiPath: "/api/pay/*" },
    ],
  });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Blinks server running on http://localhost:${PORT}`);
  console.log(`Actions endpoint: http://localhost:${PORT}/api/pay/{requestId}`);
});

export { app };
