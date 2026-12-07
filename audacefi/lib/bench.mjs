// Constructeurs d'instructions du banc AudaceFI (programme devnet).
// Recopiés du code public servi par https://sandbox.audacefi.app (module bench-client
// embarqué dans le site, lu le 07/12/2026), car @audacefi/bench-client n'est pas sur npm.
// Même ordre de comptes et mêmes données : le serveur refuse toute transaction différente.
import { createHash } from "node:crypto";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const BENCH_FEE_BPS = 10n;

const U64_MAX = 18446744073709551615n;

export function anchorDiscriminator(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

function u64(v) {
  if (v < 0n || v > U64_MAX) throw new RangeError(`u64 hors limites : ${v}`);
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
}

function i32(v) {
  if (!Number.isInteger(v) || v < -0x80000000 || v > 0x7fffffff) throw new RangeError(`i32 hors limites : ${v}`);
  const b = Buffer.alloc(4);
  b.writeInt32LE(v);
  return b;
}

export function deriveBenchPdas(programId) {
  const pda = (seed) => PublicKey.findProgramAddressSync([Buffer.from(seed)], programId)[0];
  return { config: pda("config"), vaultAuthority: pda("vault_authority"), feeAuthority: pda("fee_authority") };
}

export function derivePricePda(programId, mintDevnet) {
  return PublicKey.findProgramAddressSync([Buffer.from("price"), mintDevnet.toBuffer()], programId)[0];
}

// Compte de jetons associé (ATA), propriétaire hors courbe autorisé pour les PDA.
export function deriveAta(mint, owner) {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID)[0];
}

// Création idempotente de l'ATA (instruction 1 du programme ATA).
function createAtaIdempotentIx(payer, ata, owner, mint) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

export function buildPlayerOutputAtaIx({ player, tokenMintDevnet, usdcMintDevnet, direction }) {
  const mint = direction === "buy" ? tokenMintDevnet : usdcMintDevnet;
  return createAtaIdempotentIx(player, deriveAta(mint, player), player, mint);
}

export function buildPostPriceIx({ programId, poster, mintDevnet, price, expo }) {
  const p = deriveBenchPdas(programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.config, isSigner: false, isWritable: false },
      { pubkey: poster, isSigner: true, isWritable: true },
      { pubkey: mintDevnet, isSigner: false, isWritable: false },
      { pubkey: derivePricePda(programId, mintDevnet), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([anchorDiscriminator("post_price"), u64(price), i32(expo)]),
  });
}

export function buildSwapIx({ programId, player, tokenMintDevnet, usdcMintDevnet, direction, amountIn }) {
  const p = deriveBenchPdas(programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.config, isSigner: false, isWritable: false },
      { pubkey: tokenMintDevnet, isSigner: false, isWritable: false },
      { pubkey: usdcMintDevnet, isSigner: false, isWritable: false },
      { pubkey: derivePricePda(programId, tokenMintDevnet), isSigner: false, isWritable: false },
      { pubkey: p.vaultAuthority, isSigner: false, isWritable: false },
      { pubkey: deriveAta(tokenMintDevnet, p.vaultAuthority), isSigner: false, isWritable: true },
      { pubkey: deriveAta(usdcMintDevnet, p.vaultAuthority), isSigner: false, isWritable: true },
      { pubkey: p.feeAuthority, isSigner: false, isWritable: false },
      { pubkey: deriveAta(usdcMintDevnet, p.feeAuthority), isSigner: false, isWritable: true },
      { pubkey: player, isSigner: true, isWritable: true },
      { pubkey: deriveAta(tokenMintDevnet, player), isSigner: false, isWritable: true },
      { pubkey: deriveAta(usdcMintDevnet, player), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([anchorDiscriminator("swap"), Buffer.from([direction === "buy" ? 0 : 1]), u64(amountIn)]),
  });
}

// Lecture du dernier prix posté sur la chaîne (compte PDA "price").
export function decodePriceAccount(data) {
  if (data.length < 69) throw new Error(`Compte de prix trop court : ${data.length} octets`);
  return {
    price: data.readBigUInt64LE(40),
    expo: data.readInt32LE(48),
    postedAt: Number(data.readBigInt64LE(52)),
    slot: data.readBigUInt64LE(60),
  };
}

const pow10 = (n) => 10n ** BigInt(n);

// Montant reçu estimé, même calcul entier que le site (frais de 10 points de base côté USDC).
export function quoteBenchSwap({ direction, amountInRaw, price, expo, tokenDecimals, usdcDecimals }) {
  if (amountInRaw <= 0n || price <= 0n) return { amountOutRaw: 0n, feeUsdcRaw: 0n };
  if (direction === "buy") {
    const fee = (amountInRaw * BENCH_FEE_BPS) / 10000n;
    const net = amountInRaw - fee;
    const [num, den] = expo >= 0
      ? [net * pow10(tokenDecimals), price * pow10(usdcDecimals + expo)]
      : [net * pow10(tokenDecimals + Math.abs(expo)), price * pow10(usdcDecimals)];
    return { amountOutRaw: num / den, feeUsdcRaw: fee };
  }
  const [num, den] = expo >= 0
    ? [amountInRaw * price * pow10(usdcDecimals + expo), pow10(tokenDecimals)]
    : [amountInRaw * price * pow10(usdcDecimals), pow10(tokenDecimals + Math.abs(expo))];
  const gross = num / den;
  const fee = (gross * BENCH_FEE_BPS) / 10000n;
  return { amountOutRaw: gross - fee, feeUsdcRaw: fee };
}

export function rawToHuman(raw, decimals) {
  if (decimals === 0) return Number(raw);
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  return Number(`${neg ? "-" : ""}${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals)}`);
}

// Même règle que le site : un des deux côtés doit être l'USDC.
export function planBenchSwap({ tokenInMainnet, tokenOutMainnet, amountInHuman }, config) {
  if (!(amountInHuman > 0)) return { ok: false, message: "Le montant doit être positif." };
  const usdcIn = tokenInMainnet === config.usdcMintMainnet;
  if (usdcIn === (tokenOutMainnet === config.usdcMintMainnet)) return { ok: false, message: "Un des deux côtés doit être l'USDC." };
  const tokenMainnet = usdcIn ? tokenOutMainnet : tokenInMainnet;
  const token = config.mints.find((m) => m.mintMainnet === tokenMainnet);
  if (!token) return { ok: false, message: "Ce jeton n'a pas de jumeau devnet." };
  const usdc = config.mints.find((m) => m.mintMainnet === config.usdcMintMainnet);
  if (!usdc) return { ok: false, message: "USDC devnet absent de la configuration." };
  const decIn = usdcIn ? usdc.decimals : token.decimals;
  return {
    ok: true,
    direction: usdcIn ? "buy" : "sell",
    tokenMainnet,
    tokenMintDevnet: token.mintDevnet,
    usdcMintDevnet: usdc.mintDevnet,
    tokenDecimals: token.decimals,
    usdcDecimals: usdc.decimals,
    amountInRaw: BigInt(Math.round(amountInHuman * 10 ** decIn)),
  };
}
