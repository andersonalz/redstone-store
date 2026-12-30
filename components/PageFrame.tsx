import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";

export function PageFrame({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <Header />
      <main>{children}</main>
      <Footer />
    </>
  );
}
