import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileText } from "lucide-react";
import { notFound } from "next/navigation";
import { getSiteContent } from "@/lib/site-content-server";
export const dynamic = "force-dynamic";

type PolicyPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({
  params,
}: PolicyPageProps): Promise<Metadata> {
  const { slug } = await params;
  const {policies} = await getSiteContent();
  const policy = policies.find(item=>item.slug===slug);
  return policy
    ? { title: policy.title, description: policy.description }
    : {};
}

export default async function PolicyPage({ params }: PolicyPageProps) {
  const { slug } = await params;
  if (!["terms","privacy","shipping","returns"].includes(slug)) notFound();
  const {policies,updatedAt} = await getSiteContent();
  const policy = policies.find(item=>item.slug===slug);
  if (!policy) notFound();

  return (
    <div className="policy-page">
      <section className="simple-page-hero">
        <div className="site-container">
          <span className="hero-round-icon">
            <FileText size={29} />
          </span>
          <span className="eyebrow">قوانین رداستون</span>
          <h1>{policy.title}</h1>
          <p>{policy.description}</p>
        </div>
      </section>
      <section className="site-container policy-layout">
        <aside>
          <strong>قوانین فروشگاه</strong>
          {policies.map((item) => (
            <Link
              className={slug === item.slug ? "is-current" : ""}
              href={`/policies/${item.slug}`}
              key={item.slug}
            >
              {item.title}
            </Link>
          ))}
        </aside>
        <article>
          <p className="policy-updated">آخرین به‌روزرسانی: {new Intl.DateTimeFormat("fa-IR",{dateStyle:"long",timeZone:"Asia/Tehran"}).format(new Date(updatedAt))}</p>
          {policy.sections.map(({title, body},index) => (
            <section key={index}>
              <h2>{title}</h2>
              <p className="site-content-text">{body}</p>
            </section>
          ))}
          <div className="policy-contact">
            پرسشی درباره این صفحه داری؟
            <Link href="/contact">
              تماس با پشتیبانی
              <ArrowLeft size={16} />
            </Link>
          </div>
        </article>
      </section>
    </div>
  );
}
