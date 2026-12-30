import { CommerceNavigation } from "./CommerceNavigation";
import { PageFrame } from "@/components/PageFrame";
import { StoreProvider } from "./store-context";
import "./commerce.css";

export default function CommerceLayout({ children }: { children: React.ReactNode }) {
  return <PageFrame><div className="commerce-app"><StoreProvider>
    <CommerceNavigation />{children}
  </StoreProvider></div></PageFrame>;
}
