import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Profile",
  description: "Your Elo rating, accuracy and the questions you have missed.",
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return children;
}
