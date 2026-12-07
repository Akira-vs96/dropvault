import { PublicGroupClientPage } from "./public-group-client";

export function generateStaticParams() {
  return [{ public_token: "_" }];
}

export default function PublicGuestGroupPage() {
  return <PublicGroupClientPage />;
}
