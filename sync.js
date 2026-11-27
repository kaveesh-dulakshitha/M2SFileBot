import { MongoClient } from "mongodb";
import { google } from "googleapis";

const client = new MongoClient(process.env.MONGODB_URI);

async function sendTelegramMessage(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text,
      parse_mode: "HTML",
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram Error: ${errText}`);
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

async function run() {
  try {
    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });
    const spreadsheetId = process.env.SPREADSHEET_ID;
    const sheetName = "Sheet1";

    const existingRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${sheetName}!A2:B`,
    });

    const existingIds = new Set();
    const existingNames = new Set();

    for (const row of existingRes.data.values || []) {
      const uid = String(row?.[0] ?? "").trim();
      const fname = String(row?.[1] ?? "").trim();
      if (uid) existingIds.add(uid);
      if (fname) existingNames.add(fname);
    }

    await client.connect();
    const db = client.db("SithuFilmsBot");
    const docs = await db
      .collection("files")
      .find(
        {},
        {
          projection: {
            unique_id: 1,
            file_name: 1,
            file_size: 1,
          },
        }
      )
      .toArray();

    const newDocs = docs.filter((doc) => {
      const uid = String(doc.unique_id ?? "").trim();
      const fname = String(doc.file_name ?? "").trim();
      if (!uid && !fname) return false;
      if (uid && existingIds.has(uid)) return false;
      if (fname && existingNames.has(fname)) return false;
      return true;
    });

    if (newDocs.length === 0) {
      console.log("No new files found.");
      return;
    }

    const newRows = newDocs.map((doc) => [
      String(doc.unique_id ?? "").trim(),
      String(doc.file_name ?? "").trim(),
      String(doc.file_size ?? "").trim(),
    ]);

    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${sheetName}!A1:C1`,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: {
        values: newRows,
      },
    });

    const fileList = newDocs
      .map(
        (doc, idx) =>
          `${idx + 1}. <b>${escapeHtml(doc.file_name)}</b> (${escapeHtml(doc.file_size)})`
      )
      .join("\n");

    const message =
      `🎬 <b>New ${newDocs.length} Files Added Google Sheet! 😊</b>\n\n` +
      `${fileList}`;

    await sendTelegramMessage(message);
    console.log(`Appended ${newDocs.length} new rows and sent Telegram alert.`);
  } catch (error) {
    await sendTelegramMessage(
      `⚠️ <b>MongoDB to Sheets Sync Failed:</b>\n${escapeHtml(error.message)}`
    );
    throw error;
  } finally {
    await client.close();
  }
}

run();
