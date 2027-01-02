import { HomeBattery, homeBatteryMetadata } from "@/components/HomeBattery";

export const metadata = homeBatteryMetadata("de");

export default function Page() {
  return <HomeBattery lang="de" />;
}
