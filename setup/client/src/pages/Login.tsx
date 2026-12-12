/**
 * Login.tsx — App is now publicly accessible.
 * /login is no longer used; redirect all visitors to home.
 */
import { Redirect } from "wouter";

export default function Login() {
  return <Redirect to="/" />;
}
