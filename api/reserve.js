import { neon } from "@neondatabase/serverless";
import { randomBytes } from "node:crypto";

const ALLOWED_BRANCHES = ["본점", "동부점", "서부지점"];
const ALLOWED_PRODUCTS = ["한우 세트", "과일 세트", "쌀 세트"];

function getSeoulDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function isValidDate(value) {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function createReceiptNo() {
  const date = getSeoulDate().replaceAll("-", "");
  const random = randomBytes(4).toString("hex").toUpperCase();
  return "SG" + date + random;
}

async function ensureTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS reservations (
      id BIGSERIAL PRIMARY KEY,
      receipt_no TEXT,
      name TEXT NOT NULL,
      branch TEXT NOT NULL,
      product TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      receive_date DATE,
      pickup_date TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // 기존 버전에서 생성된 테이블도 새 구조로 자동 보완합니다.
  await sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS receipt_no TEXT`;
  await sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS receive_date DATE`;
  await sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS pickup_date TEXT`;

  await sql`
    UPDATE reservations
    SET receive_date = NULLIF(pickup_date, '')::DATE
    WHERE receive_date IS NULL AND pickup_date IS NOT NULL
  `;

  await sql`
    UPDATE reservations
    SET receipt_no = 'OLD-' || id::TEXT
    WHERE receipt_no IS NULL
  `;

  await sql`ALTER TABLE reservations ALTER COLUMN receipt_no SET NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS reservations_receipt_no_idx ON reservations(receipt_no)`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "허용되지 않은 요청 방식입니다." });
  }

  if (!process.env.DATABASE_URL) {
    return res.status(500).json({ error: "DATABASE_URL 환경 변수가 설정되지 않았습니다." });
  }

  const sql = neon(process.env.DATABASE_URL);

  try {
    await ensureTable(sql);

    if (req.method === "GET") {
      const reservations = await sql`
        SELECT
          receipt_no,
          name,
          branch,
          product,
          quantity,
          TO_CHAR(receive_date, 'YYYY-MM-DD') AS receive_date,
          created_at
        FROM reservations
        ORDER BY created_at DESC
        LIMIT 50
      `;

      return res.status(200).json({ success: true, reservations });
    }

    let body;
    try {
      body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    } catch {
      return res.status(400).json({ error: "예약 정보 형식이 올바르지 않습니다." });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "예약 정보가 올바르지 않습니다." });
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const branch = body.branch;
    const product = body.product;
    const quantity = Number(body.quantity);
    const receiveDate = body.receiveDate;

    if (!name || name.length > 30) {
      return res.status(400).json({ error: "이름을 1~30자 이내로 입력해 주세요." });
    }
    if (!ALLOWED_BRANCHES.includes(branch)) {
      return res.status(400).json({ error: "올바른 수령 지점을 선택해 주세요." });
    }
    if (!ALLOWED_PRODUCTS.includes(product)) {
      return res.status(400).json({ error: "올바른 상품을 선택해 주세요." });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return res.status(400).json({ error: "수량은 1~100 사이의 정수로 입력해 주세요." });
    }
    if (!isValidDate(receiveDate) || receiveDate < getSeoulDate()) {
      return res.status(400).json({ error: "오늘 이후의 올바른 받을 날짜를 선택해 주세요." });
    }

    const receiptNo = createReceiptNo();

    const saved = await sql`
      INSERT INTO reservations (
        receipt_no, name, branch, product, quantity, receive_date, pickup_date
      )
      VALUES (
        ${receiptNo}, ${name}, ${branch}, ${product}, ${quantity},
        ${receiveDate}, ${receiveDate}
      )
      RETURNING receipt_no, name, branch, product, quantity,
        TO_CHAR(receive_date, 'YYYY-MM-DD') AS receive_date, created_at
    `;

    return res.status(201).json({
      success: true,
      message: "예약이 접수되었습니다",
      receiptNo: saved[0].receipt_no,
      reservation: saved[0]
    });
  } catch (error) {
    console.error("Reservation API error:", error);
    return res.status(500).json({
      error: "데이터베이스 처리 중 오류가 발생했습니다."
    });
  }
}