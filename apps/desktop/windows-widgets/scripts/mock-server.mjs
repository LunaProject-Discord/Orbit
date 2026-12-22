// 確認用の、見本の内容を返すサーバー (scripts/check.ps1)。受け取った要求を 1 行ずつ記録する。
//   node mock-server.mjs <ポート> <記録のファイル>
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, log] = process.argv.slice(2);
const now = Date.now();
const at = (minutes) => new Date(now + minutes * 60_000).toISOString();

const mail = {
  unreadCount: 2,
  dateFormat: {},
  messages: ["三浦 里奈", "GitHub", "北沢書店"].map((from, index) => ({
    id: `019aa0c2-7b3e-7c11-9d2f-00000000000${index}`,
    from,
    subject: `見本の件名 ${index + 1}`,
    snippet: "",
    receivedAt: at(-30 * (index + 1)),
    seen: index === 2,
  })),
};
const agenda = {
  dateFormat: {},
  events: [
    {
      eventId: "019aa0c2-7b3e-7c11-9d2f-0123456789ab",
      recurrenceId: null,
      calendarId: "c1",
      title: "週次ミーティング",
      location: "オンライン",
      allDay: false,
      startAt: at(60),
      endAt: at(120),
      startDate: null,
      endDate: null,
      color: "#5B5BF0",
      visible: true,
      merged: null,
    },
  ],
};

createServer((request, response) => {
  appendFileSync(log, `${request.url} ${request.headers.authorization}\n`);
  const path = new URL(request.url, "http://localhost").pathname;
  const body = { "/v1/widgets/mail": mail, "/v1/widgets/agenda": agenda }[path];
  const allowed = request.headers.authorization === "Bearer check-token";
  response.writeHead(allowed ? (body ? 200 : 404) : 401, {
    "content-type": "application/json",
  });
  response.end(JSON.stringify(allowed && body ? body : { error: "check" }));
}).listen(Number(port));
