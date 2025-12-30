import {
  createInitializeMintInstruction, createInitializeTransferFeeConfigInstruction,
  createAssociatedTokenAccountInstruction, createMintToInstruction, createSetAuthorityInstruction,
  getAssociatedTokenAddress, getMintLen, ExtensionType, TOKEN_2022_PROGRAM_ID, AuthorityType,
  createInitializeMetadataPointerInstruction, TYPE_SIZE, LENGTH_SIZE,
} from "@solana/spl-token";
import { createInitializeInstruction, pack } from "@solana/spl-token-metadata";
import { Connection, Keypair, SystemProgram, Transaction, clusterApiUrl, sendAndConfirmTransaction } from "@solana/web3.js";
import fs from "fs";

const TOKEN_NAME = "Alpha", TOKEN_SYMBOL = "ALPHA", TOKEN_URI = "";
const DECIMALS = 9, SUPPLY = 1_000_000, FEE_BPS = 500, MAX_FEE = BigInt(1e12);
const connection = new Connection(clusterApiUrl("devnet"), "confirmed");

function loadWallet() {
  if (fs.existsSync("./wallet.json")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("./wallet.json", "utf-8"))));
  }
  const wallet = Keypair.generate();
  fs.writeFileSync("./wallet.json", JSON.stringify(Array.from(wallet.secretKey)));
  console.log("New wallet. Fund with: solana airdrop 2", wallet.publicKey.toBase58(), "--url devnet");
  return wallet;
}

async function deployAlphaToken() {
  const payer = loadWallet();
  const balance = await connection.getBalance(payer.publicKey);
  console.log("Wallet:", payer.publicKey.toBase58(), "| Balance:", balance / 1e9, "SOL");
  
  if (balance < 0.1e9) { console.log(" Need SOL: solana airdrop 2", payer.publicKey.toBase58(), "--url devnet"); return; }

  const mint = Keypair.generate(), feeCollector = Keypair.generate();
  fs.writeFileSync("./fee_collector.json", JSON.stringify(Array.from(feeCollector.secretKey)));

  const metadata = { mint: mint.publicKey, name: TOKEN_NAME, symbol: TOKEN_SYMBOL, uri: TOKEN_URI, additionalMetadata: [] };
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.MetadataPointer]);
  const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen + metadataLen);

  const tx1 = new Transaction().add(
    SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, space: mintLen, lamports, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeMetadataPointerInstruction(mint.publicKey, payer.publicKey, mint.publicKey, TOKEN_2022_PROGRAM_ID),
    createInitializeTransferFeeConfigInstruction(mint.publicKey, feeCollector.publicKey, feeCollector.publicKey, FEE_BPS, MAX_FEE, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint.publicKey, DECIMALS, payer.publicKey, null, TOKEN_2022_PROGRAM_ID),
    createInitializeInstruction({ programId: TOKEN_2022_PROGRAM_ID, mint: mint.publicKey, metadata: mint.publicKey, name: TOKEN_NAME, symbol: TOKEN_SYMBOL, uri: TOKEN_URI, mintAuthority: payer.publicKey, updateAuthority: payer.publicKey })
  );
  await sendAndConfirmTransaction(connection, tx1, [payer, mint]);

  const ata = await getAssociatedTokenAddress(mint.publicKey, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  await sendAndConfirmTransaction(connection, new Transaction().add(
    createAssociatedTokenAccountInstruction(payer.publicKey, ata, payer.publicKey, mint.publicKey, TOKEN_2022_PROGRAM_ID)
  ), [payer]);

  await sendAndConfirmTransaction(connection, new Transaction().add(
    createMintToInstruction(mint.publicKey, ata, payer.publicKey, BigInt(SUPPLY) * BigInt(10 ** DECIMALS), [], TOKEN_2022_PROGRAM_ID)
  ), [payer]);

  await sendAndConfirmTransaction(connection, new Transaction().add(
    createSetAuthorityInstruction(mint.publicKey, payer.publicKey, AuthorityType.MintTokens, null, [], TOKEN_2022_PROGRAM_ID)
  ), [payer]);

  console.log("\n ALPHA TOKEN DEPLOYED!");
  console.log("Mint:", mint.publicKey.toBase58());
  console.log("Fee Collector:", feeCollector.publicKey.toBase58());
  console.log("Explorer: https://explorer.solana.com/address/" + mint.publicKey.toBase58() + "?cluster=devnet");

  fs.writeFileSync("./token_info.json", JSON.stringify({
    name: TOKEN_NAME, symbol: TOKEN_SYMBOL, mint: mint.publicKey.toBase58(), totalSupply: SUPPLY, decimals: DECIMALS,
    transferFeeBps: FEE_BPS, feeCollector: feeCollector.publicKey.toBase58(), renounced: true, network: "devnet"
  }, null, 2));
}

deployAlphaToken().catch(console.error);