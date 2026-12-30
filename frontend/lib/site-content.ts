export type ContactContent={title:string;description:string;introduction:string;phone:string;address:string;hours:string;locationUrl:string;note:string};
export type PolicyContent={slug:string;title:string;description:string;sections:{title:string;body:string}[]};
export type SiteContent={contact:ContactContent;policies:PolicyContent[];version:number;updatedAt:string};
