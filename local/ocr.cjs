const {createWorker}=require("../.tools/node_modules/tesseract.js");
const fs=require("node:fs"), path=require("node:path");
(async()=>{
 const folder=path.resolve(".local-data/ocr");
 fs.mkdirSync(folder,{recursive:true});
 for(const lang of ["chi_sim"]){
 const file=lang+".traineddata.gz";
 const dest=path.join(folder,file);
 if(!fs.existsSync(dest))fs.copyFileSync(path.resolve(".tools/node_modules/@tesseract.js-data",lang,"4.0.0_best_int",file),dest)
 }
 const w=await createWorker("chi_sim",1,{langPath:folder,cacheMethod:"none"});
 const data=fs.readFileSync(0);
 const {data:{text}}=await w.recognize(data);
 await w.terminate();
 process.stdout.write(text);
})().catch(()=>process.exit(1))
