import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { expireUnsavedContent, activeContentWhere } from "@/server/retention";
import { daysAgo } from "@/contracts/retention";
import { ingest } from "@/server/ingest";
import { GET as videos } from "@/app/api/videos/route";
import { GET as articles } from "@/app/api/articles/route";
import { GET as workspace } from "@/app/api/[...path]/route";
import { PATCH as state } from "@/app/api/items/[id]/state/route";
import { PATCH as patchSource } from "@/app/api/sources/[id]/route";
import { biliCursor } from "@/contracts/bilibili";
import type { NormalizedItem } from "@/contracts/sources";
let owner: string, other: string, cookie: string, otherCookie: string;
beforeAll(async()=>{
  if(!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for(const isOther of [false,true]) {
    const response=await createAuth(true).api.signUpEmail({body:{email:(isOther?"retention-other":"retention")+"@example.test",password:"isolated-retention-pass-123",name:"Retention"},asResponse:true});
    const token=response.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
    const user=(await response.json()).user.id;
    if(isOther) {other=user;otherCookie=token;} else {owner=user;cookie=token;}
  }
});
afterAll(async()=>db.$disconnect());
function request(path:string,method="GET",body?:object,token=cookie) {
  return new Request("http://127.0.0.1:3000/api/"+path,{method,headers:{cookie:token,origin:"http://127.0.0.1:3000","content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
}
async function content(name:string,days:number|null,saved=false,type="article",identity=owner) {
  return db.contentItem.create({data:{ownerId:identity,title:name,canonicalUrl:"https://retention.example/"+crypto.randomUUID(),originalUrl:"https://retention.example/article",platform:type==="video"?"bilibili":"web",type,tags:[],publishedAt:days===null?null:daysAgo(days),state:{create:{ownerId:identity,saved}}}});
}
describe("publication window and saved-content retention",()=>{
  it("expires only unsaved content strictly older than a year, including later items",async()=>{
    const now=new Date(), cutoff=daysAgo(365,now);
    const expired=await content("expiry-old",400), saved=await content("expiry-saved",800,true), unknown=await content("expiry-unknown",null), recent=await content("expiry-recent",30);
    const boundary=await content("expiry-boundary",0), beforeBoundary=await content("expiry-before-boundary",0), foreign=await content("expiry-foreign",600,false,"article",other);
    await db.contentItem.update({where:{id:boundary.id},data:{publishedAt:cutoff}});
    await db.contentItem.update({where:{id:beforeBoundary.id},data:{publishedAt:new Date(cutoff.getTime()-1)}});
    await db.itemState.update({where:{itemId:expired.id},data:{later:true}});
    expect(await expireUnsavedContent(now,owner)).toBe(2);
    for(const id of [expired.id,beforeBoundary.id]) expect((await db.contentItem.findUniqueOrThrow({where:{id}})).expiredAt).not.toBeNull();
    for(const id of [saved.id,unknown.id,recent.id,boundary.id,foreign.id]) expect((await db.contentItem.findUniqueOrThrow({where:{id}})).expiredAt).toBeNull();
    expect(await expireUnsavedContent(now,owner)).toBe(0);
    expect(await db.contentItem.count({where:{id:expired.id}})).toBe(1); // Recoverable local metadata, no hard delete.
  });
  it("keeps saved content when cleanup races with saving and expires it on unsave",async()=>{
    const item=await content("save-race",500);
    const [saved]=await Promise.all([state(request("items/"+item.id+"/state","PATCH",{saved:true})),expireUnsavedContent(new Date(),owner)]);
    expect(saved.status).toBe(200);
    expect(await db.contentItem.findFirst({where:{id:item.id,...activeContentWhere()}})).not.toBeNull();
    expect((await state(request("items/"+item.id+"/state","PATCH",{saved:false}))).status).toBe(200);
    expect(await db.contentItem.findFirst({where:{id:item.id,...activeContentWhere()}})).toBeNull();
    expect((await workspace(request("items/"+item.id))).status).toBe(404);
    expect((await state(request("items/"+item.id+"/state","PATCH",{saved:true},otherCookie))).status).toBe(404);
    expect((await state(request("items/"+item.id+"/state","PATCH",{saved:true}))).status).toBe(200);
    expect((await db.contentItem.findUniqueOrThrow({where:{id:item.id}})).expiredAt).toBeNull();
  });
  it("filters videos by publication date and keeps all older favorites in the saved view",async()=>{
    const fresh=await content("range-video-new",2,false,"video"), month=await content("range-video-month",20,false,"video"), old=await content("range-video-old",500,false,"video"), saved=await content("range-video-saved",700,true,"video");
    const ids=async(q:string)=> (await (await videos(request("videos?q=range-video&"+q))).json()).items.map((item:{id:string})=>item.id);
    expect(await ids("days=7")).toEqual([fresh.id]);
    expect(await ids("")).toEqual([fresh.id,month.id]);
    expect(await ids("days=all")).toEqual([fresh.id,month.id,saved.id]);
    expect(await ids("days=7&state=saved")).toEqual([saved.id]);
    expect((await videos(request("videos?days=999"))).status).toBe(400);
    expect(await (await workspace(request("search?q=range-video-old"))).json()).toEqual({items:[]});
    expect((await workspace(request("items/"+old.id))).status).toBe(404);
    expect((await (await videos(request("videos?days=all","GET",undefined,otherCookie))).json()).total).toBe(0);
  });
  it("uses the same retention rules for RSS articles and leaves undated content readable",async()=>{
    const fresh=await content("range-article-new",3), unknown=await content("range-article-unknown",null), old=await content("range-article-old",450), saved=await content("range-article-saved",900,true);
    const ids=async(q:string)=> (await (await articles(request("articles?q=range-article&"+q))).json()).items.map((item:{id:string})=>item.id);
    expect(await ids("days=7")).toEqual([fresh.id,unknown.id]);
    expect(await ids("days=all")).toEqual([fresh.id,saved.id,unknown.id]);
    expect(await ids("days=7&state=saved")).toEqual([saved.id]);
    expect((await workspace(request("items/"+old.id))).status).toBe(404);
  });
  it("imports the selected window, preserves older saved items, and expands from a fresh Bilibili cursor",async()=>{
    const source=await db.source.create({data:{ownerId:owner,name:"window source",url:"https://space.bilibili.com/123456",type:"bilibili",capabilities:{},historyDays:30,cursor:biliCursor.parse({uid:"123456",afterAid:"123",historyComplete:true,generation:5,recentAids:["123"]})}});
    const saved=await content("ingest-saved",600,true,"video");
    const make=(name:string,days:number|null,url?:string):NormalizedItem=>({title:name,originalUrl:url||"https://ingest.example/"+name,platform:"bilibili",type:"video",description:"",publishedAt:days===null?null:daysAgo(days),metrics:{views:null,comments:null,likes:null}});
    const input=[make("recent",3),make("month",45),make("old",600),make("unknown",null),make("saved",600,saved.canonicalUrl)];
    const result=await db.$transaction(tx=>ingest(tx,owner,source.id,input));
    expect(result.counts).toMatchObject({inserted:2,duplicate:1,outside_window:2});
    expect((await patchSource(request("sources/"+source.id,"PATCH",{historyDays:90}))).status).toBe(200);
    const expanded=await db.source.findUniqueOrThrow({where:{id:source.id}});
    expect(expanded.historyDays).toBe(90);
    expect(biliCursor.parse(expanded.cursor)).toMatchObject({afterAid:null,historyComplete:false,generation:6,recentAids:[]});
    expect((await db.$transaction(tx=>ingest(tx,owner,source.id,[input[1]]))).counts.inserted).toBe(1);
    expect((await patchSource(request("sources/"+source.id,"PATCH",{historyDays:1000}))).status).toBe(400);
    const defaultSource=await db.source.create({data:{ownerId:owner,name:"default window",url:"https://rss.example/default",capabilities:{}}});
    expect(defaultSource.historyDays).toBe(365);
  });
});
