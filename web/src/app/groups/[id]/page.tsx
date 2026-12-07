import { GroupClientPage } from "./group-client";

export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function GroupPage() {
  return <GroupClientPage />;
}
