import {createRequire} from 'node:module';const R='<저장소>/';const {runnerImport}=await import(R+'node_modules/vite/dist/node/index.js');
const {module:m}=await runnerImport(import.meta.dirname+'/'+process.argv[2],{configFile:false,root:import.meta.dirname,logLevel:'error',server:{fs:{strict:false}}});await m.run(process.argv.slice(3));
