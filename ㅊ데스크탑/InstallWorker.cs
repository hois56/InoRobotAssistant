using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;

partial class Setup {
    // Keep the window, per-user shortcuts and the launched app in the original user session.
    // The elevated process can only install the embedded catalog into the fixed Program Files target.
    static class InstallWorker {
        public static bool IsAdmin(){
            using(var identity=WindowsIdentity.GetCurrent())
                return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        }
        static string Channel(string id){return "InoRobotSetup-"+id;}
        public static void Run(string[] selected,IProgress<Tuple<int,string>> progress,CancellationToken ct,
                               string testRoot=null,string testMedia=null){
            string id=Guid.NewGuid().ToString("N");
            var acl=new PipeSecurity();
            using(var identity=WindowsIdentity.GetCurrent())
                acl.AddAccessRule(new PipeAccessRule(identity.User,PipeAccessRights.FullControl,AccessControlType.Allow));
            acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null),
                              PipeAccessRights.ReadWrite,AccessControlType.Allow));
            using(var pipe=new NamedPipeServerStream(Channel(id),PipeDirection.InOut,1,PipeTransmissionMode.Byte,
                                                   PipeOptions.Asynchronous,4096,4096,acl)){
                int mask=Enumerable.Range(0,Keys.Length).Where(i=>selected.Contains(Keys[i])).Sum(i=>1<<i);
                var start=new ProcessStartInfo(Assembly.GetExecutingAssembly().Location);
                start.WorkingDirectory=Environment.SystemDirectory;
                if(testRoot==null){
                    start.UseShellExecute=true;
                    start.Verb="runas";
                    start.Arguments="--program-files "+id+" "+mask;
                }else{
                    start.UseShellExecute=false;
                    start.Arguments="--test-files "+id+" "+mask+" \""+testRoot+"\" \""+testMedia+"\"";
                }
                var pending=pipe.BeginWaitForConnection(null,null);
                ct.ThrowIfCancellationRequested();
                using(var child=Process.Start(start)){
                    var timer=Stopwatch.StartNew();
                    while(!pending.AsyncWaitHandle.WaitOne(100)){
                        if(child.HasExited||timer.Elapsed.TotalSeconds>45)
                            throw new IOException("설치 작업을 시작하지 못했습니다. 설치 위치와 쓰기 권한을 확인하세요.");
                    }
                    pipe.EndWaitForConnection(pending);
                    using(var reader=new BinaryReader(pipe))
                    using(ct.Register(()=>{try{pipe.WriteByte(1);}catch(IOException){}catch(ObjectDisposedException){}})){
                        while(true){
                            int code=reader.ReadInt32();
                            string text=reader.ReadString();
                            if(code==-1)throw new IOException(text);
                            if(code==-2)throw new OperationCanceledException();
                            if(code==-3)break;
                            if(progress!=null)progress.Report(Tuple.Create(code,text));
                        }
                        child.WaitForExit();
                        if(child.ExitCode!=0)throw new IOException("설치 작업을 완료하지 못했습니다.");
                    }
                }
            }
        }
        class Sender:IProgress<Tuple<int,string>> {
            readonly BinaryWriter writer;
            public Sender(Stream stream){writer=new BinaryWriter(stream);}
            public void Send(int value,string message){writer.Write(value);writer.Write(message);writer.Flush();}
            public void Report(Tuple<int,string> p){Send(p.Item1,p.Item2);}
        }
        public static int Receive(string[] args){
            Guid token;
            int mask;
            bool test=args[0]=="--test-files";
            if(!Guid.TryParseExact(args[1],"N",out token)||!int.TryParse(args[2],out mask)||mask<0||mask>=1<<Keys.Length)return 2;
            if(!test&&!IsAdmin())return 2;
            string root=test?args[3]:DefaultRoot;
            string media=test?args[4]:Media;
            if(test&&Directory.Exists(root))return 2;
            try{
                using(var pipe=new NamedPipeClientStream(".",Channel(token.ToString("N")),PipeDirection.InOut,
                      PipeOptions.Asynchronous,TokenImpersonationLevel.Anonymous))
                using(var cancel=new CancellationTokenSource()){
                    pipe.Connect(10000);
                    var sender=new Sender(pipe);
                    pipe.ReadAsync(new byte[1],0,1).ContinueWith(t=>{
                        try{cancel.Cancel();}catch(ObjectDisposedException){}
                    });
                    try{
                        var selected=Keys.Where((k,i)=>(mask&(1<<i))!=0).ToArray();
                        Install(root,selected,media,sender,cancel.Token);
                        sender.Send(-3,"");
                        return 0;
                    }catch(OperationCanceledException){sender.Send(-2,"");return 2;}
                    catch(Exception ex){sender.Send(-1,ex.Message);return 1;}
                }
            }catch(IOException){return 1;}catch(TimeoutException){return 1;}
        }
    }
}
