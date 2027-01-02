import { HomeBattery, homeBatteryMetadata } from "@/components/HomeBattery";

export const metadata = homeBatteryMetadata("nl");

export default function Page() {
  return <HomeBattery lang="nl" />;
}
