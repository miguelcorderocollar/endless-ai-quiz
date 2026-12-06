import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to keep your Elo, streak and done list on every device.",
};

export default function SignInLayout({ children }: { children: React.ReactNode }) {
  return children;
}
