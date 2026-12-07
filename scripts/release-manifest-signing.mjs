import fs from 'node:fs/promises';

// Keep signing keys outside the repository and the published asset directory.
export async function releaseSigningKey(env=process.env){
 const file=env.RIFT_BUDDY_RELEASE_SIGNING_KEY_FILE;
 return file?fs.readFile(file):null;
}
