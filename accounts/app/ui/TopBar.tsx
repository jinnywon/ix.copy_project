"use client";

import { BASE_PATH } from "@/lib/base";

export interface Me { email: string; isAccounts: boolean; canSeeSales: boolean; canOneOff: boolean; authMode: "azure" | "password" }

/** Page header: title, the ix tools (same host — README "Deploy"), who is signed in. */
export function TopBar({ me, active }: { me: Me | null; active: "accounts" | "outstanding" | "rep-check" | "client-list" | "skills" | "info" }) {
  return (
    <header className="top">
      <div className="brand">
        <h1>Timeless Accounts</h1>
        {me?.authMode === "azure" ? (
          <nav className="ix-nav">
            <a href="/compare/">Invoice Review</a>
            <a href="/setup">Xero-Setup</a>
            <a href="/extra">Extra-Xero</a>
            <a className={`skills-link${active === "skills" ? " on" : ""}`} href={`${BASE_PATH}/skills`}><span className="sk-star">★</span><span className="sk-txt">Skills</span><span className="sk-star2">✦</span></a>
            <a className={active === "accounts" ? "on" : ""} href={`${BASE_PATH}/`}>Accounts</a>
            <a className={active === "outstanding" ? "on" : ""} href={`${BASE_PATH}/outstanding`}>Outstanding payments</a>
            <a className={active === "rep-check" ? "on" : ""} href={`${BASE_PATH}/rep-check`}>Repeating check</a>
            <a className={active === "client-list" ? "on" : ""} href={`${BASE_PATH}/client-list`}>Client list</a>
            <a href="/xero-app">Apps</a>
            <a className={active === "info" ? "on" : ""} href={`${BASE_PATH}/info`}>Information</a>
          </nav>
        ) : (
          <nav className="ix-nav">
            <a className={`skills-link${active === "skills" ? " on" : ""}`} href={`${BASE_PATH}/skills`}><span className="sk-star">★</span><span className="sk-txt">Skills</span><span className="sk-star2">✦</span></a>
            <a className={active === "accounts" ? "on" : ""} href={`${BASE_PATH}/`}>Accounts</a>
            <a className={active === "outstanding" ? "on" : ""} href={`${BASE_PATH}/outstanding`}>Outstanding payments</a>
            <a className={active === "rep-check" ? "on" : ""} href={`${BASE_PATH}/rep-check`}>Repeating check</a>
            <a className={active === "client-list" ? "on" : ""} href={`${BASE_PATH}/client-list`}>Client list</a>
            <a className={active === "info" ? "on" : ""} href={`${BASE_PATH}/info`}>Information</a>
          </nav>
        )}
      </div>
      <div className="who">
        {me && <span className="muted">{me.email}{me.isAccounts ? " · Accounts" : ""}</span>}
        {me?.authMode === "azure" ? (
          <a className="btn" href="/.auth/logout">Sign out</a>
        ) : (
          <form method="post" action={`${BASE_PATH}/api/logout`}><button className="btn" type="submit">Sign out</button></form>
        )}
      </div>
    </header>
  );
}
