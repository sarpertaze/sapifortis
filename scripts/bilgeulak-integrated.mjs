import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {inventory,json,pairFiles,project,testPairs,verify} from './package-bilgeulak-assets.mjs';

// A fresh, build-specific signature for offline installation. Nothing written
// here can add trust to a different build or change an installed profile.
export async function stageIntegratedModel(){
  const selection=await json('training/bilgeulak/product-selection.json');
  const pins=(await json('training/bilgeulak/product-export.lock.json')).files;
  const src=join(project,'.cache/bilgeulak-product/v1-15000');
  const model=join(src,'Q4_K_M.gguf');
  await verify(model,selection);
  await verify(join(src,'protocol.json'),{sha256:pins['protocol.json']});
  await verify(join(src,'tokenizer.json'),{sha256:selection.tokenizerSha256});
  const folder=await mkdtemp(join(project,'.cache/bilgeulak-integrated-'));
  const active='model-'+randomUUID();
  const store=join(folder,'bilgeulak-v1');
  const slot=join(store,active);
  await mkdir(slot,{recursive:true});
  const manifest=Buffer.from(JSON.stringify({...selection,revision:1,license:'MIT',chatFormatSha256:pins['protocol.json']}));
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const trust={publicKeyPem:publicKey.export({type:'spki',format:'pem'}),
    manifestSha256:[createHash('sha256').update(manifest).digest('hex')]};
  await writeFile(join(slot,'manifest.json'),manifest);
  await writeFile(join(slot,'manifest.sig'),sign(null,manifest,privateKey));
  const target=join(slot,'sapifortis-bilgeulak-v1.gguf');
  await copyFile(model,target);
  await verify(target,selection);
  await writeFile(join(store,'active.json'),JSON.stringify({active}));
  for(const [file,pin] of Object.entries(pairFiles(testPairs))){
    const dest=join(folder,'Translation',file);
    await mkdir(dirname(dest),{recursive:true});
    const source=join(project,'.cache/bilgeulak-languages/Translation',file);
    await verify(source,pin);
    await copyFile(source,dest);
    await verify(dest,pin);
  }
  return {folder,trust,files:await inventory(folder)};
}
