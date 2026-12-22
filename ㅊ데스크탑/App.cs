using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

static class Desktop {
#if !LAUNCHER
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    // The x64 Windows job also covers the bridge if the local server crashes.
    [StructLayout(LayoutKind.Explicit,Size=144)]
    struct JobLimits { [FieldOffset(16)] public uint LimitFlags; }
    [DllImport("kernel32.dll",EntryPoint="CreateJobObjectW")]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes,IntPtr name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(SafeFileHandle job,int kind,ref JobLimits info,int size);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(SafeFileHandle job,IntPtr process);
    static SafeFileHandle ServerJob(){
        var job=CreateJobObject(IntPtr.Zero,IntPtr.Zero);
        var limits=new JobLimits { LimitFlags=0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if(job.IsInvalid||!SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(limits))){
            job.Dispose();
            throw new Exception("내부 서버 종료 설정을 적용하지 못했습니다.");
        }
        return job;
    }
#endif
    static string Quote(string arg) {
        return "\"" + Regex.Replace(Regex.Replace(arg, "(\\\\*)\"", "$1$1\\\""), "(\\\\+)$", "$1$1") + "\"";
    }
    static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    [STAThread] static int Main(string[] args) {
        try {
#if LAUNCHER
            var candidates = Directory.GetDirectories(Home).Select(p=>new {
                dir=p, match=Regex.Match(Path.GetFileName(p),@"^(\d+\.\d+\.\d+)(?:-?b(?:eta\.?)?(\d+))?$")
            }).Where(x=>x.match.Success && new[]{"InoRobot.exe","node.exe","WebView2Loader.dll","Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","bridge/InoRobotVirtualControllerBridge.exe","tools/desktop-bridge.cjs","tools/serve-local.cjs","tools/routes.cjs","tools/serve-video.cjs","tools/virtual-vision-server.cjs","tools/virtual-vision-protocols.cjs","tools/collaboration-server.cjs","groups.json","packed.json","0_Home/ko/index.html","shared/offline.js","ready"}.All(f=>File.Exists(Path.Combine(x.dir,f))))
              .OrderByDescending(x=>new Version(x.match.Groups[1].Value))
              .ThenByDescending(x=>x.match.Groups[2].Success?int.Parse(x.match.Groups[2].Value):int.MaxValue);
            var chosen=candidates.FirstOrDefault();
            if(chosen==null) throw new Exception("실행 가능한 버전이 없습니다. 설치 파일을 다시 실행하세요.");
            var start=new ProcessStartInfo(Path.Combine(chosen.dir,"InoRobot.exe"),string.Join(" ",args.Select(Quote)));
            start.WorkingDirectory=chosen.dir;
            start.UseShellExecute=false;
            Process.Start(start);
#else
            Directory.SetCurrentDirectory(Home);
            bool test=args.Contains("--test-server");
            string route=args.FirstOrDefault(AppWindows.ValidRoute)??"/";
            // Program Files is read-only during use. Keep the port in per-user runtime data.
            string runtime=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"InoRobot Assistant","Runtime");
            Directory.CreateDirectory(runtime);
            string key;
            using(var sha=SHA256.Create()){
                var bytes=System.Text.Encoding.UTF8.GetBytes(Home.TrimEnd('\\').ToUpperInvariant());
                key=BitConverter.ToString(sha.ComputeHash(bytes),0,12).Replace("-","");
            }
            string info=Path.Combine(runtime,key+".txt");
            if(test)key+="-test";
            using(var mutex=new Mutex(false,@"Local\InoRobotAssistantDesktop-"+key)) {
                bool owned;
                try {owned=mutex.WaitOne(0);} catch(AbandonedMutexException){owned=true;}
                if(!owned){
                    if(!test)AppWindows.Activate(key,route);
                    return 0;
                }
                int port=18765;
                var socket=new TcpListener(IPAddress.Loopback,port);
                try {socket.Start();} catch(SocketException) {socket=new TcpListener(IPAddress.Loopback,0);socket.Start();}
                port=((IPEndPoint)socket.LocalEndpoint).Port;
                socket.Stop();
                string url="http://127.0.0.1:"+port;
                var start=new ProcessStartInfo(Path.Combine(Home,"node.exe"),"tools/serve-local.cjs "+port);
                start.UseShellExecute=false;
                start.CreateNoWindow=true;
                start.RedirectStandardOutput=true;
                start.RedirectStandardInput=!test;
                start.WorkingDirectory=Home;
                start.EnvironmentVariables.Remove("NODE_OPTIONS");
                start.EnvironmentVariables["INOROBOT_SERVER_HOST"]="127.0.0.1";
                start.EnvironmentVariables["INOROBOT_STANDALONE_SIMULATION"]="1";
                start.EnvironmentVariables["INOROBOT_EXIT_WHEN_PAGES_CLOSED"]=test?"1":"0";
                if(test) start.EnvironmentVariables["INOROBOT_ALLOW_REAL_CONTROLLER"]="false";
                byte[] token=new byte[32];
                using(var rng=RandomNumberGenerator.Create())rng.GetBytes(token);
                start.EnvironmentVariables["INOROBOT_VIRTUAL_BUS_TOKEN"]=Convert.ToBase64String(token);
                using(var job=ServerJob())
                using(var server=Process.Start(start)) {
                    try {
                        if(!AssignProcessToJobObject(job,server.Handle)) throw new Exception("내부 서버를 앱에 연결하지 못했습니다.");
                        if(server.StandardOutput.ReadLine()==null) throw new Exception("내부 서버를 시작하지 못했습니다.");
                        var output=server.StandardOutput.ReadToEndAsync();
                        if(test){
                            File.WriteAllText(info,url);
                            server.WaitForExit();
                        }else{
                            SetProcessDPIAware();
                            Application.EnableVisualStyles();
                            using(var windows=new AppWindows(url,key,route,Path.GetDirectoryName(runtime)))
                                Application.Run(windows);
                            server.StandardInput.Close();
                            server.WaitForExit(9000);
                        }
                    } finally {
                        if(!server.HasExited) server.Kill();
                        if(test)File.Delete(info);
                    }
                }
            }
#endif
            return 0;
        } catch(Exception e) {
            if(!args.Contains("--test-server")) MessageBox.Show(e.Message,"InoRobot Assistant",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
