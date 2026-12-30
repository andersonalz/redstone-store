export type ArticleInput={slug:string;title:string;excerpt:string;category:string;authorName:string;readMinutes:number;coverUrl:string;status:"draft"|"published";content:{heading:string;body:string}[]};
export type JournalArticle=ArticleInput&{id:string;version:number;publishedAt:string|null;updatedAt:string};
export type JournalPage={items:Omit<JournalArticle,"content">[];total:number;page:number;pageSize:number};
