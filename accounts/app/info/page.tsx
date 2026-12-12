"use client";

import { useEffect, useState } from "react";
import { TopBar, type Me } from "../ui/TopBar";
import { BASE_PATH } from "@/lib/base";
import { DAILY_NOON, REVIEW_HOURS, REVIEW_EVERY_DAY, nextSlot, whenText } from "@/lib/schedule";

// Information (owner, 22 Oct 2026): when ix reads Xero, what the yellow "Xero data from …" line means, the Xero daily
// limit, and the remittance mailbox — Korean / English. The times come from lib/schedule.ts.

export default function InfoPage() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe); }, []);
  return (
    <main className="wrap wide info-page">
      <TopBar me={me} active="info" />
      <h2 style={{ margin: "4px 0 10px" }}>Information</h2>

      <section className="panel">
        <h3>1. Xero 자동 읽기 시간 / When ix reads Xero by itself</h3>
        <p className="hint">시드니 시간 / Sydney time. 그 사이에는 마지막으로 읽은 데이터를 보여줘요 / In between, pages show the last read.</p>
        <div className="table-scroll">
          <table>
            <thead><tr><th>화면 / Page</th><th>자동 읽기 / Automatic read</th><th>다음 / Next</th></tr></thead>
            <tbody>
              <tr><td>Outstanding payments (미납 · 이메일 · 리피팅 / unpaid · emails · repeating)</td><td>월–금 12시 / Mon–Fri 12:00</td><td>{whenText(nextSlot(DAILY_NOON))}</td></tr>
              <tr><td>Accounts — Unpaid invoices · Aged · Monthly sales</td><td>월–금 12시 / Mon–Fri 12:00</td><td>{whenText(nextSlot(DAILY_NOON))}</td></tr>
              <tr><td>Skipped payment 납부 조회 / paid-invoice check</td><td>월–금 12시 / Mon–Fri 12:00</td><td>{whenText(nextSlot(DAILY_NOON))}</td></tr>
              <tr><td>Invoice Review (리피팅 5개 조직 / repeating, 5 orgs)</td><td>매일 12시 / Every day 12:00</td><td>{whenText(nextSlot(REVIEW_HOURS, Date.now(), REVIEW_EVERY_DAY))}</td></tr>
              <tr><td>Remittance 메일 미리 읽기 / remittance emails (Microsoft, Xero 아님 / not Xero)</td><td>월–금 8시 / Mon–Fri 08:00</td><td>—</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h3>2. 노란 칸 / The yellow line</h3>
        <p>🕒 <b>Xero data from …</b> = 이 화면의 데이터를 Xero 에서 읽은 시간 / when this page&apos;s data was read from Xero.</p>
        <p><b>next automatic read</b> = 다음 자동 읽기 / the next scheduled read.</p>
        <p><b>Refresh</b> = 지금 바로 Xero 에서 다시 읽기 (급할 때만) / read Xero now (only when needed).</p>
      </section>

      <section className="panel">
        <h3>3. Xero 하루 한도 / Xero daily limit</h3>
        <p>Xero 는 회사(SOR · TCCS · TPM · TF)마다 <b>하루 5,000번</b>까지만 읽게 해줘요. / Xero allows <b>5,000 reads a day</b> per company.</p>
        <p>다 쓰면 빨간 줄에 <b>&quot;Xero daily limit used up — back about 7:44 am&quot;</b> 처럼 나와요. 그 시간까지는 마지막 데이터를 보여주고, 그 뒤에 다시 읽어요. /
          When it is used up, the red line says <b>&quot;Xero daily limit used up — back about …&quot;</b>; the page keeps the last read until then and reads again afterwards.</p>
        <p>그래서 자동 읽기를 하루 1–2번으로 줄였어요 — Refresh 는 꼭 필요할 때만 눌러 주세요. / That is why ix reads only once or twice a day — please press Refresh only when you need to.</p>
      </section>

      <section className="panel">
        <h3>4. Remittance 메일 / Remittance emails</h3>
        <p>Rec Auto OK 는 같은 금액 인보이스가 여러 개일 때 remittance@ 메일함의 Remittance Advice (PDF 포함)에서 인보이스 번호를 찾아요. /
          When several invoices have the same amount, Rec Auto OK looks for the invoice number in the Remittance Advice emails (PDFs too) in remittance@.</p>
        <p>ix 는 <b>remittance@ 메일함만</b> 읽을 수 있고, 메일은 저장하지 않아요. / ix can read <b>only the remittance@ mailbox</b> and keeps no emails.</p>
      </section>
    </main>
  );
}
