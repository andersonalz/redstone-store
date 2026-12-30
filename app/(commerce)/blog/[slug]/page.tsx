import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ChevronLeft, Clock3, Home, Sparkles } from "lucide-react";
import { notFound } from "next/navigation";
import { getArticle } from "@/lib/journal-server";
import Image from "next/image";
export const dynamic="force-dynamic";

type ArticlePageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({
  params,
}: ArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await getArticle(slug);
  if (!article) return {};
  return {
    title: article.title,
    description: article.excerpt,
    alternates: { canonical: `/blog/${article.slug}` },
  };
}

export default async function ArticlePage({ params }: ArticlePageProps) {
  const { slug } = await params;
  const article = await getArticle(slug);
  if (!article) notFound();

  return (
    <article className="article-page">
      <header className="article-header">
        <div className="site-container article-header-inner">
          <nav className="breadcrumbs" aria-label="مسیر مقاله">
            <Link href="/">
              <Home size={14} />
              خانه
            </Link>
            <ChevronLeft size={14} />
            <Link href="/blog">مجله</Link>
          </nav>
          <span className="eyebrow">{article.category}</span>
          <h1>{article.title}</h1>
          <p>{article.excerpt}</p>
          <div className="article-byline">
            <span>{article.authorName}</span>
            <i />
            {article.publishedAt&&<time dateTime={article.publishedAt}>{new Intl.DateTimeFormat("fa-IR",{dateStyle:"long",timeZone:"Asia/Tehran"}).format(new Date(article.publishedAt))}</time>}
            <span>
              <Clock3 size={15} />
              زمان مطالعه {article.readMinutes.toLocaleString("fa-IR")} دقیقه
            </span>
          </div>
        </div>
      </header>
      <div className="site-container article-body-grid">
        <aside>
          <strong>در این مقاله</strong>
          {article.content.map((section,index) => (
            <a href={`#section-${index+1}`} key={index}>
              {section.heading}
            </a>
          ))}
        </aside>
        <div className="article-body">
          <div className="article-lead-visual">
            {article.coverUrl?<Image src={article.coverUrl} alt={article.title} width={1200} height={720} unoptimized/>:<Sparkles size={45} />}
          </div>
          {article.content.map((section,index) => (
            <section id={`section-${index+1}`} key={index}>
              <h2>{section.heading}</h2>
              <p className="site-content-text">{section.body}</p>
            </section>
          ))}
          <Link className="button button-primary" href="/products?difficulty=beginner">
            دیدن مدل‌های مناسب شروع
            <ArrowLeft size={18} />
          </Link>
        </div>
      </div>
    </article>
  );
}
