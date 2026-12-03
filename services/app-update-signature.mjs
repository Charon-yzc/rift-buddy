import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';

const prefix='# rift-buddy-release-signature ';
const signaturePattern=/^[A-Za-z0-9+/]{86}==$/;
const isEd25519=key=>key.asymmetricKeyType==='ed25519';
const invalidSignature=message=>Object.assign(Error(message),{releaseSignature:true});

function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
 return JSON.stringify(value);
}

function signedBytes(kind,manifest){
 const {signature,...payload}=manifest;
 return Buffer.from(`Rift Buddy release manifest v1\n${kind}\n${canonical(payload)}`);
}

export function signReleaseManifest(kind,manifest,privateKey){
 const key=privateKey?.type==='private'?privateKey:createPrivateKey(privateKey);
 if(!isEd25519(key))throw Error('发布清单签名私钥必须使用 Ed25519');
 return {...manifest,signature:sign(null,signedBytes(kind,manifest),key).toString('base64')};
}

export function verifyReleaseManifest(kind,manifest,publicKey){
 if(!publicKey||!Object.hasOwn(manifest,'signature'))return false;
 const signature=manifest.signature;
 try{
  const key=publicKey?.type==='public'?publicKey:createPublicKey(publicKey);
  if(typeof signature==='string'&&signaturePattern.test(signature)&&isEd25519(key)){
   const raw=Buffer.from(signature,'base64');
   if(raw.toString('base64')===signature&&verify(null,signedBytes(kind,manifest),key,raw))return true;
  }
 }catch{}
 throw invalidSignature('发布清单签名无效，请等待维护者核对发布资产');
}

export function signedChecksumLine(manifest,privateKey){
 if(!privateKey)return '';
 const signed=signReleaseManifest('full',manifest,privateKey);
 return `${prefix}${signed.bytes} ${signed.signature}\n`;
}

export function verifySignedChecksum(text,manifest,publicKey){
 if(!publicKey)return null;
 const lines=text.split(/\r?\n/).filter(line=>line.startsWith(prefix.trimEnd()));
 if(!lines.length)return null;
 const match=lines.length===1&&/^(\d+) (\S+)$/.exec(lines[0].slice(prefix.length));
 const bytes=match&&Number(match[1]);
 if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>512*1024*1024)throw invalidSignature('发布清单签名格式不正确');
 verifyReleaseManifest('full',{...manifest,bytes,signature:match[2]},publicKey);
 return bytes;
}
