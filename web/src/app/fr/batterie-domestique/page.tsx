import { HomeBattery, homeBatteryMetadata } from "@/components/HomeBattery";

export const metadata = homeBatteryMetadata("fr");

export default function Page() {
  return <HomeBattery lang="fr" />;
}
