import { neon } from "@neondatabase/serverless";

const ALLOWED_BRANCHES = ["본점", "동부점", "서부지점"];
const ALLOWED_PRODUCTS = ["한우 세트", "과일 세트", "쌀 세트"];

async function ensureTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS reservations (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      branch TEXT NOT NULL,
      product TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      pickup_date TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export default async function handler(req, res) {
  if (!process.env.DATABASE_URL) {
    return res.status(500).json({ error: "DATABASE_URL 환경 변수가 설정되지 않았습니다." });
  }

  const sql = neon(process.env.DATABASE_URL);

  try {
    await ensureTable(sql);

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const name = String(body.name || "").trim();
      const branch = String(body.branch || "").trim();
      const product = String(body.product || "").trim();
      const quantity = Number.parseInt(body.quantity, 10);
      const pickupDate = String(body.pickupDate || "").trim();

      if (!name) {
        return res.status(400).json({ error: "이름을 입력해 주세요." });
      }
      if (!ALLOWED_BRANCHES.includes(branch)) {
        return res.status(400).json({ error: "올바른 지점을 선택해 주세요." });
      }
      if (!ALLOWED_PRODUCTS.includes(product)) {
        return res.status(400).json({ error: "올바른 상품을 선택해 주세요." });
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({ error: "수량은 1 이상이어야 합니다." });
      }
      if (!pickupDate) {
        return res.status(400).json({ error: "받을 날짜를 선택해 주세요." });
      }

      const rows = await sql`
        INSERT INTO reservations (name, branch, product, quantity, pickup_date)
        VALUES (${name}, ${branch}, ${product}, ${quantity}, ${pickupDate})
        RETURNING id, name, branch, product, quantity, pickup_date, created_at
      `;

      const saved = rows[0];
      return res.status(201).json({
        message: "예약이 접수되었습니다",
        id: saved.id,
        reservation: saved
      });
    }

    if (req.method === "GET") {
      const rows = await sql`
        SELECT id, name, branch, product, quantity, pickup_date, created_at
        FROM reservations
        ORDER BY id DESC
        LIMIT 50
      `;

      return res.status(200).json({ reservations: rows });
    }

    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).json({ error: "허용되지 않은 요청 방식입니다." });
  } catch (error) {
    console.error("Reservation API error:", error);
    return res.status(500).json({ error: "데이터베이스 처리 중 오류가 발생했습니다." });
  }
}