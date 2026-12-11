import { createHmac, randomUUID } from 'node:crypto';

const encode=value=>encodeURIComponent(String(value)).replace(/[!'()*]/g,char=>`%${char.charCodeAt(0).toString(16).toUpperCase()}`);
export function authorization(url,credentials,{nonce=randomUUID(),timestamp=Math.floor(Date.now()/1000)}={}){
  const oauth={oauth_consumer_key:credentials.consumerKey,oauth_token:credentials.token,oauth_nonce:nonce,oauth_timestamp:String(timestamp),oauth_signature_method:'HMAC-SHA1',oauth_version:'1.0'};
  const parsed=new URL(url),params=[...parsed.searchParams,...Object.entries(oauth)].map(([key,value])=>[encode(key),encode(value)]).sort(([ak,av],[bk,bv])=>ak<bk?-1:ak>bk?1:av<bv?-1:av>bv?1:0);
  const normalized=params.map(pair=>pair.join('=')).join('&'),base=`GET&${encode(parsed.origin+parsed.pathname)}&${encode(normalized)}`;
  oauth.oauth_signature=createHmac('sha1',`${encode(credentials.consumerSecret)}&${encode(credentials.tokenSecret)}`).update(base).digest('base64');
  return 'OAuth '+Object.entries(oauth).map(([key,value])=>`${encode(key)}="${encode(value)}"`).join(', ');
}
