import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync,copyFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join,resolve,relative,dirname} from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {runtime} from './package.mjs'

const src=fileURLToPath(new URL('./',import.meta.url))
const project=resolve(src,'..')
const work=resolve(project,'var','android-build')
const debug=process.argv.includes('--debug')
const test=process.argv.includes('--test')
const out=test?'instrument':debug?'debug':'universal'
const source=relative(work,src)
const local=path=>relative(work,resolve(path))
const sdk=local(process.env.EPOS_ANDROID_SDK||join(work,'sdk'))
const platform=join(sdk,'platforms','android-36','android.jar')
const tools=join(sdk,'build-tools',process.env.EPOS_BUILD_TOOLS||'android-16')
const ndk=local(process.env.EPOS_NDK||join(work,'ndk'))
const mobile=local(process.env.EPOS_NODE_MOBILE||join(work,'mobile'))
const jdk=local(process.env.EPOS_JAVA_HOME||join(work,'jdk',readdirSync(join(work,'jdk')).find(n=>n.startsWith('jdk-'))))
const sign=debug?'debug-signing':'../android-signing'
const version=readFileSync(join(src,'AndroidManifest.xml'),'utf8').match(/android:versionName="([^"]+)"/)[1]
const output=debug||test?join(out,test?'Tests.apk':'Epos-debug.apk'):join('..','..','release','Epos-'+version+'.apk')
const modes=[
  ['arm64-v8a','aarch64-linux-android','aarch64-linux-android'],
  ['armeabi-v7a','armv7a-linux-androideabi','arm-linux-androideabi'],
  ['x86_64','x86_64-linux-android','x86_64-linux-android']
]

process.chdir(work)
const run=(file,...args)=>{
  const p=spawnSync(file,args,{stdio:'inherit',windowsHide:true})
  if(p.error)throw p.error
  if(p.status!==0)throw Error(file+' failed ('+p.status+')')
}
const j=(name,...args)=>run(join(jdk,'bin',name+'.exe'),...args)
const sdkTool=(name,...args)=>run(join(tools,name+'.exe'),...args)
const apkSign=(...args)=>j('java','-jar',join(tools,'lib','apksigner.jar'),...args)
const mkdir=path=>mkdirSync(path,{recursive:true})
const dest=(...p)=>join(out,...p)
for(const dir of ['classes','dex','assets'])mkdir(dest(dir))
mkdir(dirname(output))
const code=join(source,test?'test':'src')
const manifest=dest('AndroidManifest.xml')
let xml=readFileSync(join(test?code:source,'AndroidManifest.xml'),'utf8')
if(debug)xml=xml.replace('<application ','<application android:debuggable="true" ')
writeFileSync(manifest,xml)
const aapt=['link','-I',platform,'--manifest',manifest,'-o',dest('base.apk')]
if(!test){
  await runtime(resolve(dest('assets')),resolve(mobile))
  sdkTool('aapt2','compile','--dir',join(source,'res'),'-o',dest('res.zip'))
  aapt.push('-A',dest('assets'),dest('res.zip'))
}
sdkTool('aapt2',...aapt)
const classes=dest('classes')
const javaFiles=readdirSync(code).filter(n=>n.endsWith('.java')).map(n=>join(code,n))
j('javac','--release','8','-Xlint:-options','-encoding','UTF-8','-classpath',platform,'-d',classes,...javaFiles)
j('jar','cf',dest('classes.jar'),'-C',classes,'.')
j('java','-cp',join(tools,'lib','d8.jar'),'com.android.tools.r8.D8','--min-api','26','--lib',platform,
  '--output',dest('dex'),dest('classes.jar'))
const additions=['-C',dest('dex'),'classes.dex']
if(!test){
  for(const [abi,arch,triple] of modes){
    if(debug&&abi!=='x86_64')continue
    console.log('Native runtime:',abi)
    const libs=dest('lib',abi)
    mkdir(libs)
    copyFileSync(join(mobile,'bin',abi,'libnode.so'),join(libs,'libnode.so'))
    copyFileSync(join(ndk,'sysroot','usr','lib',triple,'libc++_shared.so'),join(libs,'libc++_shared.so'))
    run(join(ndk,'bin','clang.exe'),'--target='+arch+'26','--sysroot='+join(ndk,'sysroot'),
      '-shared','-fPIC','-O2','-fvisibility=hidden','-Wl,-soname,libepos.so',
      '-Wl,-z,max-page-size=16384,-z,common-page-size=16384','-Wl,--no-undefined',
      join(source,'native.c'),'-L'+libs,'-lnode','-o',join(libs,'libepos.so'))
    additions.push('-C',out,join('lib',abi))
  }
}
j('jar','uf',dest('base.apk'),...additions)
sdkTool('zipalign','-f','-P','16','4',dest('base.apk'),dest('aligned.apk'))
mkdir(sign)
const key=join(sign,'epos.p12')
const secret=join(sign,'password')
if(!existsSync(key)){
  if(existsSync(secret))throw Error('Restore signing key before releasing an update')
  writeFileSync(secret,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600})
  j('keytool','-genkeypair','-alias','epos','-keyalg','RSA','-keysize','3072','-sigalg','SHA256withRSA',
    '-validity','10000','-keystore',key,'-storetype','PKCS12','-storepass:file',secret,'-dname',debug?'CN=Epos test':'CN=Epos Reader')
}
apkSign('sign','--ks',key,'--ks-key-alias','epos','--ks-pass','file:'+secret,'--v4-signing-enabled','false',
    '--out',output,dest('aligned.apk'))
apkSign('verify','--verbose','--print-certs',output)
sdkTool('zipalign','-c','-P','16','4',output)
const apk=readFileSync(output)
console.log(JSON.stringify({apk:resolve(output),bytes:apk.length,sha256:createHash('sha256').update(apk).digest('hex')}))
