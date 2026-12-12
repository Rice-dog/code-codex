"""Production native-wrapper + installed official backend, isolated synthetic auth.
No actual login, inference, user-home write, live desktop mutation or network service.
"""
import base64,datetime,hashlib,json,os,pathlib,queue,shutil,socket,subprocess,sys,tempfile,threading,time,urllib.request,urllib.error,argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
parser=argparse.ArgumentParser()
parser.add_argument('--wrapper',default='target/release/code-codex.exe')
parser.add_argument('--backend',type=pathlib.Path)
parser.add_argument('--out',default='artifacts/account-primary-internal')
args=parser.parse_args()
official=args.backend
if official is None:
 locations=subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command',
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex).InstallLocation'],encoding='utf-8-sig').splitlines()
 if len(locations)!=1 or not locations[0]:parser.error('Specify --backend for a missing or ambiguous Codex installation')
 official=pathlib.Path(locations[0])/'app/resources/codex.exe'
if not official.is_file():parser.error('Specify --backend pointing to the installed official backend')
out=pathlib.Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
root=pathlib.Path(tempfile.mkdtemp(prefix='codecodex-primary-internal-'));home=root/'profile';source=root/'selected';backup=root/'backup';runtime=root/'runtime';runtime.mkdir();(runtime/'data').mkdir();
(runtime/'storage-layout.json').write_text('{"schema":1,"product":"Code-Codex"}')
wrapper=runtime/'code-codex.exe';shutil.copyfile(args.wrapper,wrapper)
for folder in [home,source,backup]:
 folder.mkdir();(folder/'config.toml').write_text('cli_auth_credentials_store="file"\nchatgpt_base_url="http://127.0.0.1:9"\n[analytics]\nenabled=false\n')
 (folder/'managed-auth-source.json').write_text('{"schema":1,"store":"file"}')
def jwt(who):
 def enc(x):return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
 return enc({'alg':'none'})+'.'+enc({'email':who+'@example.invalid','sub':'synthetic-user-'+who,'exp':int(time.time())+3600,'https://api.openai.com/profile':{'email':who+'@example.invalid'},'https://api.openai.com/auth':{'chatgpt_account_id':'synthetic-'+who,'chatgpt_user_id':'synthetic-user-'+who,'chatgpt_plan_type':'plus'}})+'.synthetic-invalid-signature'
def auth(folder,who):
 t=jwt(who);(folder/'auth.json').write_text(json.dumps({'auth_mode':'chatgpt','OPENAI_API_KEY':None,'tokens':{'id_token':t,'access_token':t,'refresh_token':'synthetic-refresh-'+who,'account_id':'synthetic-'+who},'last_refresh':datetime.datetime.now(datetime.timezone.utc).isoformat()}))
auth(home,'alpha');auth(backup,'alpha');auth(source,'beta');(home/'keep.txt').write_text('unrelated profile data')
s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();key='1'*32;control='2'*32
params={'schema':1,'rendererPort':54321,'port':port,'key':key,'control':control,'backend':str(official),'blocked':[],'officialImage':sys.executable}
env=os.environ.copy();env['CODEX_HOME']=str(home);env['CODE_CODEX_STARTUP_BACKEND']=json.dumps(params)
for k in ['OPENAI_API_KEY','OPENAI_BASE_URL','CODEX_API_KEY','CODEX_ACCESS_TOKEN','CODEX_CLI_PATH']:env.pop(k,None)
for k in ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY']:env[k]='http://127.0.0.1:9'
env['NO_PROXY']='127.0.0.1,localhost'
q=queue.Queue();notifications=[];serial=0
stderr=(out/'native-stderr.txt').open('w',encoding='utf8')
p=subprocess.Popen([str(wrapper),'-c','cli_auth_credentials_store="file"','app-server'],env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=stderr,text=True,encoding='utf8')
def pump():
 for line in p.stdout:
  try:q.put(json.loads(line))
  except: q.put({'invalid':True})
threading.Thread(target=pump,daemon=True).start()
def call(method,params):
 global serial;serial+=1;ident=serial;p.stdin.write(json.dumps({'id':ident,'method':method,'params':params})+'\n');p.stdin.flush();end=time.monotonic()+15
 while time.monotonic()<end:
  v=q.get(timeout=max(.01,end-time.monotonic()))
  if v.get('id')==ident:return v
  notifications.append(v)
 raise TimeoutError(method)
http=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def command(value,secret=control):
 body=json.dumps(value).encode() if secret==control else b''
 req=urllib.request.Request(f'http://localhost:{port}/{key}/control',body,{'Content-Type':'application/json','x-code-codex-control':secret})
 try:
  with http.open(req,timeout=45) as r:return r.status,json.loads(r.read())
 except urllib.error.HTTPError as e:return e.code,{'rejected':True,'diagnostic':e.read(8192).decode('utf8','replace')}

def cold_identity():
 # Fresh unwrapped official process, same isolated persisted home. No network
 # account/read or inference: getAuthStatus returns its native cached identity.
 probe=subprocess.Popen([str(official),'-c','cli_auth_credentials_store="file"','app-server'],env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf8')
 replies=queue.Queue()
 def read():
  for line in probe.stdout:
   try:replies.put(json.loads(line))
   except ValueError:pass
 threading.Thread(target=read,daemon=True).start()
 def rpc(ident,method,params):
  probe.stdin.write(json.dumps({'id':ident,'method':method,'params':params})+'\n');probe.stdin.flush()
  while True:
   value=replies.get(timeout=15)
   if value.get('id')==ident:return value
 try:
  assert 'result' in rpc(1,'initialize',{'clientInfo':{'name':'cold-fixture','version':'0.0.0'}})
  return rpc(2,'getAuthStatus',{'includeToken':True,'refreshToken':False})['result']
 finally:
  probe.stdin.close()
  try:probe.wait(timeout=10)
  except subprocess.TimeoutExpired:probe.kill();probe.wait()
def check_local_executor_store():
 config = home / 'config.toml'
 original_config = config.read_text(encoding='utf8')
 config.write_text(original_config.replace('store="file"', 'store="keyring"'), encoding='utf8')
 requests = []

 class RejectRegistration(BaseHTTPRequestHandler):
  def do_POST(self):
   requests.append(self.command)
   self.send_response(401)
   self.send_header('Content-Length', '0')
   self.end_headers()

  def log_message(self, *_):
   pass

 with ThreadingHTTPServer(('127.0.0.1', 0), RejectRegistration) as endpoint:
  serving = threading.Thread(target=endpoint.serve_forever, daemon=True)
  serving.start()
  command = ['-c', 'forced_login_method="chatgpt"', 'exec-server',
             '--remote', f'http://127.0.0.1:{endpoint.server_port}',
             '--environment-id', 'env_fixture']
  def run(executable, overrides=()):
   return subprocess.run([str(executable), *overrides, *command], env=env,
                         stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=12)
  try:
   baseline = run(official)
   assert 'requires ChatGPT authentication' in baseline.stderr and not requests
   checks.append('Unwrapped executor reproduces missing auth in a mismatched isolated store')
   wrapped = run(wrapper)
   assert requests == ['POST'] and 'requires ChatGPT authentication' not in wrapped.stderr
   checks.append('Wrapped executor uses the same managed file store and reaches the rejecting loopback registration endpoint')
   explicit = run(wrapper, ('-c', 'cli_auth_credentials_store="keyring"'))
   assert 'requires ChatGPT authentication' in explicit.stderr and requests == ['POST']
   checks.append('An explicit native executor store takes precedence over the managed default')
  finally:
   endpoint.shutdown()
   serving.join()
   config.write_text(original_config, encoding='utf8')

def check_local_executor_stdio():
 # The desktop sets this flag for exec-server. Use a local stand-in to
 # reproduce both pipe directions without opening another desktop or login.
 backend = root / 'executor-stdio.py'
 backend.write_text(
  'import os, sys\n'
  'assert os.environ["CODEX_EXEC_SERVER_EXIT_ON_STDIN_CLOSE"] == "true"\n'
  'if "self-exit" not in sys.argv:\n'
  ' print("eof:" + sys.stdin.read(), flush=True)\n'
  'print("executor diagnostic", file=sys.stderr, flush=True)\n'
  'sys.exit(17)\n', encoding='utf8')
 executor_env = env.copy()
 executor_env['CODEX_HOME'] = str(root)
 executor_env['CODE_CODEX_STARTUP_BACKEND'] = json.dumps({'backend': sys.executable})
 executor_env['CODEX_EXEC_SERVER_EXIT_ON_STDIN_CLOSE'] = 'true'
 command = [str(wrapper), '-u', str(backend), 'exec-server']
 eof = subprocess.run(command, input='closed', capture_output=True, text=True,
                      env=executor_env, timeout=10)
 assert (eof.returncode, eof.stdout.strip(), eof.stderr.strip()) == (17, 'eof:closed', 'executor diagnostic')
 checks.append('Executor receives caller EOF and the wrapper preserves its stdout, stderr and exit code')
 with subprocess.Popen([*command, 'self-exit'], stdin=subprocess.PIPE,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=executor_env) as process:
  try:
   assert process.wait(timeout=10) == 17
  finally:
   if process.poll() is None:
    process.kill()
 checks.append('Executor exit completes the wrapper even while caller stdin remains open')

def check_auxiliary_app_server():
 # Computer Use starts this second app-server through its Node helper while
 # the desktop's primary listener remains active. It must not bind that port.
 script = r'''
 const {spawn}=require("node:child_process");
 const child=spawn(process.argv[1],["app-server"],{env:process.env,stdio:["pipe","pipe","pipe"]});
 let buffer="",error="",auth;
 child.stdout.on("data",data=>{
   buffer+=data.toString();
   while(buffer.includes("\n")){
     const end=buffer.indexOf("\n"),line=buffer.slice(0,end);buffer=buffer.slice(end+1);
     const reply=JSON.parse(line);
     if(reply.id===2){auth=reply.result?.authToken;child.stdin.end();}
   }
 });
 child.stderr.on("data",data=>error+=data.toString());
 child.on("close",status=>process.stdout.write(JSON.stringify({status,auth,stderr:error})));
 for(const value of [
   {id:1,method:"initialize",params:{clientInfo:{name:"auxiliary-fixture",version:"0.0.0"}}},
   {method:"initialized"},
   {id:2,method:"getAuthStatus",params:{includeToken:true,refreshToken:false}}
 ])child.stdin.write(JSON.stringify(value)+"\n");
 setTimeout(()=>child.kill(),15000).unref();
 '''
 helper = subprocess.run(['node', '-e', script, str(wrapper)], env=env,
                         capture_output=True, text=True, timeout=20)
 assert helper.returncode == 0, helper.stderr
 observed = json.loads(helper.stdout)
 assert observed['status'] == 0 and observed.get('auth') == json.loads((home/'auth.json').read_text())['tokens']['access_token'], observed
 assert 'stage=bind' not in observed['stderr'], observed
 checks.append('A Node-owned auxiliary app-server reads the same official identity over stdio without competing for the primary listener')

checks=[];result={'scope':'Production native wrapper and installed official backend with synthetic invalid credentials. Proxy/backend constrained to loopback; no inference, actual login, desktop switch or token-authority refresh.','passed':False,'checks':checks}
try:
 assert 'result' in call('initialize',{'clientInfo':{'name':'codecodex-primary-fixture','version':'0.0.0'},'capabilities':{'experimentalApi':True}})
 p.stdin.write('{"method":"initialized"}\n');p.stdin.flush()
 status,info=command({'action':'status'});assert status==200 and info.get('primarySwitch')==2,info;checks.append('Launch-owned native control advertises its actual primary capability')
 check_auxiliary_app_server()
 assert command({'action':'primary-switch'},'wrong')[0]==403;checks.append('Unauthenticated control changes no authorization')
 status,info=command({'action':'primary-switch','source':str(source),'backup':str(backup),'email':'beta@example.invalid','operationId':'3'*32})
 assert status==200 and info.get('completed') is True,info;checks.append('Native-only selected credential login and official identity confirmation complete')
 observed=call('getAuthStatus',{'includeToken':True,'refreshToken':False});assert observed.get('result',{}).get('authToken')==json.loads((home/'auth.json').read_text())['tokens']['access_token'],{'safeResultKeys':list(observed)};checks.append('The ordinary desktop connection reads the actual selected identity')
 assert (home/'keep.txt').read_text()=='unrelated profile data';checks.append('Managed handoff preserves unrelated profile files')
 assert json.loads((home/'auth.json').read_text())['tokens']['account_id']=='synthetic-beta';checks.append('Complete managed authorization, including refresh material, is persisted for normal restart')
 assert cold_identity().get('authToken')==json.loads((home/'auth.json').read_text())['tokens']['access_token'];checks.append('Fresh unwrapped official process reloads the selected managed identity from disk')
 assert all(not(str(x.get('id','')).startswith('code-codex-primary-')) for x in notifications);checks.append('Private native replies are not forwarded to the renderer connection')
 assert not any('accessToken' in json.dumps(x) or 'synthetic-refresh-' in json.dumps(x) for x in notifications);checks.append('Forwarded notifications contain no credential material')
 # A pre-dispatch identity mismatch must restore beta without asking the live
 # backend to log out or replay an uncertain login.
 shutil.copyfile(home/'auth.json',backup/'auth.json');status,info=command({'action':'primary-switch','source':str(source),'backup':str(backup),'email':'wrong@example.invalid','operationId':'4'*32})
 assert status==200 and info.get('restored') is True and info.get('loginDispatched') is False,info
 assert call('getAuthStatus',{'includeToken':True,'refreshToken':False})['result']['authToken']==json.loads((home/'auth.json').read_text())['tokens']['access_token'];checks.append('Wrong target source restores the prior store without changing live identity or replaying login')
 check_local_executor_store()
 check_local_executor_stdio()
 # Native logout relinquishes only the transport-owned provider. This is an
 # isolated synthetic account, never the user's official GUI.
 assert 'result' in call('account/logout',{});assert call('getAuthStatus',{'includeToken':False,'refreshToken':False})['result'].get('authMethod') is None;checks.append('Ordinary logout releases primary credential ownership')
 assert not (home/'auth.json').exists() and cold_identity().get('authMethod') is None;checks.append('Official logout deletes persisted managed authorization and cold restart stays logged out')
 result['passed']=True
finally:
 p.stdin.close()
 try:p.wait(timeout=10)
 except subprocess.TimeoutExpired:p.kill();p.wait()
 stderr.close();result['wrapperSha256']=hashlib.sha256(wrapper.read_bytes()).hexdigest();result['backendVersion']=subprocess.check_output([str(official),'--version'],text=True).strip();(out/'result.json').write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result))
 # Synthetic stores are deliberately retained on failure for diagnosis.
 if result['passed']:shutil.rmtree(root)
