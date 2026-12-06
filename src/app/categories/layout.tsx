import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Categories",
  description:
    "Pick the topics you want to be quizzed on, from models and labs to ethics and memes.",
};

export default function CategoriesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
