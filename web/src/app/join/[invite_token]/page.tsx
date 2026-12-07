import { JoinClientPage } from "./join-client";

export function generateStaticParams() {
  return [{ invite_token: "_" }];
}

export default function JoinGroupPage() {
  return <JoinClientPage />;
}
