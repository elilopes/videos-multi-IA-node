import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {invokePersistentPythonWorker,closePersistentPythonWorkers,getActivePythonWorkers} from './python-worker-client.mjs';

test('persistent Python worker serves multiple requests through the same process',async t=>{
 const executable=process.env.MULTIAI_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
 const probe=spawnSync(executable,['--version'],{encoding:'utf8',timeout:5000});
 if(probe.error||probe.status!==0){t.skip('Python interpreter not available on this runner.');return;}
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-persistent-worker-'));
 const workerPath=path.join(root,'echo_worker.py');
 await writeFile(workerPath,`import json, os, sys
for line in sys.stdin:
    request = json.loads(line)
    print(json.dumps({"ok": True, "data": {"pid": os.getpid(), "value": request["payload"]["value"]}}), flush=True)
`);
 try{
  const [first,second]=await Promise.all([
   invokePersistentPythonWorker({executable,workerPath,payload:{operation:'echo',payload:{value:'first'}},timeout:10000}),
   invokePersistentPythonWorker({executable,workerPath,payload:{operation:'echo',payload:{value:'second'}},timeout:10000}),
  ]);
  const third=await invokePersistentPythonWorker({executable,workerPath,payload:{operation:'echo',payload:{value:'third'}},timeout:10000});
  assert.equal(first.value,'first');
  assert.equal(second.value,'second');
  assert.equal(third.value,'third');
  assert.equal(first.pid,second.pid);
  assert.equal(second.pid,third.pid);
 }finally{
  await closePersistentPythonWorkers();
  assert.deepEqual(getActivePythonWorkers(),[],'persistent Python workers must be fully reaped before test teardown');
  await rm(root,{recursive:true,force:true});
 }
});
