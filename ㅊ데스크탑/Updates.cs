using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;

sealed class Updates {
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    readonly string data,origin;
    readonly Func<int> count;
    readonly Func<Form> owner;
    readonly bool enabled;
    string status="checking",version="",hash="",notes="",completed,folder;
    bool stopped,reopen;
    public bool Pending {get{return status=="ready"&&!reopen;}}
    TaskCompletionSource<bool> change=new TaskCompletionSource<bool>();
    static string Resource(string name){
        using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(name)))return reader.ReadToEnd();
    }
    public Updates(string userData,string url,Func<int> windows,Func<Form> primary){
        data=userData;origin=url;count=windows;owner=primary;
        try{
            string root=Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\InoRobotAssistantDesktop","InstallLocation",null) as string;
            if(String.IsNullOrEmpty(root)||!File.Exists(Path.Combine(root,"Launcher.exe"))||
                !String.Equals(InstalledApp.Latest(root),Path.Combine(root,Build.Version),StringComparison.OrdinalIgnoreCase)||
                !String.Equals(Application.ExecutablePath,Path.Combine(root,Build.Version,"InoRobot.exe"),StringComparison.OrdinalIgnoreCase)||
                FileVersionInfo.GetVersionInfo(Application.ExecutablePath).ProductVersion!=Build.Version)return;
            enabled=true;
            var path=Path.Combine(data,"update-notes.json");
            if(File.Exists(path)){
                var saved=json.Deserialize<string[]>(File.ReadAllText(path));
                File.Delete(path);
                if(saved.Length==2&&saved[0]==Build.Version)completed=saved[1]??"";
            }
        }catch(Exception ex){Log(ex);}
    }
    void Log(Exception ex){try{File.WriteAllText(Path.Combine(data,"update-error.log"),ex.Message);}catch{}}
    void Set(string value){
        status=value;
        var prior=change;
        change=new TaskCompletionSource<bool>();
        prior.TrySetResult(true);
    }
    ProcessStartInfo Helper(bool install){
        var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe"),
            "-NoProfile -NonInteractive -EncodedCommand "+Convert.ToBase64String(Encoding.Unicode.GetBytes(Resource("updater.ps1"))));
        info.UseShellExecute=false;info.CreateNoWindow=true;info.WorkingDirectory=Environment.SystemDirectory;
        info.RedirectStandardOutput=!install;info.StandardOutputEncoding=install?null:Encoding.UTF8;
        var env=info.EnvironmentVariables;
        env["IRA_UPDATE_APP"]=Application.ExecutablePath;
        env["IRA_UPDATE_DIR"]=folder;
        env["IRA_UPDATE_MODE"]=install?"install":"check";
        env["IRA_UPDATE_PID"]=Process.GetCurrentProcess().Id.ToString();
        env["IRA_UPDATE_REOPEN"]=reopen?"1":"0";
        env["IRA_UPDATE_VERSION"]=version;
        env["IRA_UPDATE_SHA256"]=hash;
        return info;
    }
    static void Cleanup(string dir){
        try{if(dir!=null&&Directory.Exists(dir))Directory.Delete(dir,true);}catch(IOException){}catch(UnauthorizedAccessException){}
    }
    public async void Start(){
        if(!enabled)return;
        await Task.Delay(3000);
        if(!stopped)await Check();
    }
    async Task Check(){
        version="";notes="";hash="";Set("checking");
        try{
            folder=Path.Combine(Path.GetTempPath(),"ira-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            using(var proc=Process.Start(Helper(false))){
                string next=await proc.StandardOutput.ReadLineAsync();
                if(next!=null){
                    version=Version.Parse(next).ToString();
                    Set("downloading");
                    hash=await proc.StandardOutput.ReadLineAsync();
                    var line=await proc.StandardOutput.ReadLineAsync();
                    if(line!=null)notes=json.Deserialize<string>(line)??"";
                }
                await Task.Run(()=>proc.WaitForExit());
                if(proc.ExitCode!=0||(next!=null&&(hash==null||hash.Length!=64)))throw new IOException("Update preparation failed");
                Set(next==null?"current":"ready");
            }
        }catch(Exception ex){
            if(!(ex is IOException))Log(ex);
            Set(version==""?"offline":"failed");
        }finally{if(status!="ready"||stopped)Cleanup(folder);}
    }
    string Local(string body,string language){
        if(body==null||!body.StartsWith("{"))return body;
        try{
            var map=json.Deserialize<System.Collections.Generic.Dictionary<string,string>>(body);
            string result;
            if(map.TryGetValue(language,out result)||map.TryGetValue("en",out result))return result;
        }catch{}
        return "";
    }
    public async Task Attach(CoreWebView2 core,Form form){
        if(!enabled)return;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(Resource("update.js").Replace("__ORIGIN__",origin));
        core.WebMessageReceived+=async(s,e)=>{
            if(!e.Source.StartsWith(origin+"/",StringComparison.Ordinal))return;
            int id=0;
            try{
                var parts=e.TryGetWebMessageAsString().Split('|');
                if(parts.Length!=3||!int.TryParse(parts[0],out id))return;
                string action=parts[1];
                if(form!=owner()){
                    core.PostWebMessageAsJson(json.Serialize(new{id,status="disabled"}));
                    return;
                }
                switch(action){
                    case "GET":break;
                    case "GET/wait/checking":case "GET/wait/downloading":
                        if(action=="GET/wait/"+status)await change.Task;
                        break;
                    case "POST":
                        if(status!="offline"&&status!="failed")throw new InvalidOperationException();
                        var retry=Check();
                        if(retry.IsCompleted)await retry;
                        break;
                    case "POST/ack":completed=null;break;
                    case "POST/skip":
                        if(status!="ready")throw new InvalidOperationException();
                        reopen=false;Set("skipped");Cleanup(folder);break;
                    case "POST/install":case "POST/close":
                        if(status!="ready"||count()!=1)throw new InvalidOperationException();
                        if(action=="POST/close"){
                            var safe=await core.ExecuteScriptAsync("!window.desktopUpdateBlocked?.()");
                            if(safe!="true"||status!="ready"||count()!=1)throw new InvalidOperationException();
                        }
                        break;
                    default:return;
                }
                if(stopped||form.IsDisposed||form!=owner()||!core.Source.StartsWith(origin+"/",StringComparison.Ordinal))return;
                core.PostWebMessageAsJson(json.Serialize(new{id,status,version,notes=Local(notes,parts[2]),blocked=count()>1,
                    justUpdated=completed!=null,updatedVersion=Build.Version,updatedNotes=Local(completed,parts[2]),accepted=true}));
                if(action=="POST/close"){
                    reopen=true;
                    form.Close();
                    if(!form.IsDisposed)reopen=false;
                }
            }catch(Exception){
                if(!form.IsDisposed)try{core.PostWebMessageAsJson(json.Serialize(new{id,error=true}));}catch{}
            }
        };
    }
    public void NotifyOwner(CoreWebView2 core,bool refresh){
        if(enabled&&core!=null&&core.Source.StartsWith(origin+"/",StringComparison.Ordinal))
            core.PostWebMessageAsJson(json.Serialize(new{blocked=count()>1,refresh}));
    }
    public void Finish(bool normal){
        stopped=true;
        if(status!="ready")return;
        if(!normal){Cleanup(folder);return;}
        try{
            File.WriteAllText(Path.Combine(folder,"notes.json"),json.Serialize(new[]{version,notes}));
            using(var helper=Process.Start(Helper(true))){}
        }catch(Exception ex){Log(ex);Cleanup(folder);}
    }
}
