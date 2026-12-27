using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Collections.Generic;
using Microsoft.Win32;

partial class Setup {
    const string InstallKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\InoRobotAssistantDesktop";
    static readonly string[][] CoreFiles=TextFile("core.tsv").Split('\n').Select(s=>s.Split('\t')).ToArray();
#if DELTA
    static string Cache(string[] row){return Path.Combine(Media,"core",row[3]);}
    static bool Matches(string path,string expected,string alternate,bool compressed) {
        if(!File.Exists(path))return false;
        try {
            using(var sha=SHA256.Create())
            using(var input=File.OpenRead(path))
            using(var data=compressed?(Stream)new GZipStream(input,CompressionMode.Decompress):input){
                string hash=BitConverter.ToString(sha.ComputeHash(data)).Replace("-","").ToLowerInvariant();
                return hash==expected||hash==alternate;
            }
        }catch(InvalidDataException){return false;}
    }
    static void CopyVerifiedCore(string prior,string stage){
        foreach(var row in CoreFiles){
            string target=Path.Combine(stage,row[0]);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            string file=Cache(row);
            if(!File.Exists(file))file=Path.Combine(prior,row[0]);
            // Never carry ACLs, alternate streams or a junction into Program Files.
            using(var source=File.OpenRead(file))
            using(var output=File.Create(target))source.CopyTo(output);
            if(!Matches(target,row[3],null,false))throw new InvalidDataException(row[0]);
        }
        if(FileVersionInfo.GetVersionInfo(Path.Combine(stage,"InoRobot.exe")).ProductVersion!=Build.Version)
            throw new InvalidDataException("프로그램 버전이 일치하지 않습니다.");
    }
    static void FetchCore(HttpClient client,string url,List<string[]> batch){
        if(batch.Count==0)return;
        long first=long.Parse(batch[0][1]);
        long last=first+batch.Sum(r=>long.Parse(r[2]))-1;
        if(last>=first){
            using(var request=new HttpRequestMessage(HttpMethod.Get,url)){
                request.Headers.Range=new RangeHeaderValue(first,last);
                using(var response=client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult()){
                    var range=response.Content.Headers.ContentRange;
                    if(response.StatusCode!=HttpStatusCode.PartialContent||range==null||range.From!=first||range.To!=last||range.Length!=Core)
                        throw new InvalidDataException("업데이트 다운로드 범위 오류");
                    using(var stream=response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()){
                        var buffer=new byte[131072];
                        foreach(var row in batch){
                            using(var output=File.Create(Cache(row))){
                                for(long left=long.Parse(row[2]);left>0;){
                                    int n=stream.Read(buffer,0,(int)Math.Min(left,buffer.Length));
                                    if(n==0)throw new EndOfStreamException();
                                    output.Write(buffer,0,n);
                                    left-=n;
                                }
                            }
                            if(!Matches(Cache(row),row[3],null,false))throw new InvalidDataException(row[0]);
                        }
                    }
                }
            }
        }else foreach(var row in batch)File.WriteAllBytes(Cache(row),new byte[0]);
        batch.Clear();
    }
    static void Prepare(string prior,string[] selected,HttpClient client,string url){
        // Check the target drive before offering to close the running app.
        if(new DriveInfo(Path.GetPathRoot(prior)).AvailableFreeSpace<Core+SelectedBytes(selected)+Reserve)
            throw new IOException("설치 공간이 부족합니다. 필요한 공간 "+Units(Core+SelectedBytes(selected)+Reserve));
        Directory.CreateDirectory(Path.Combine(Media,"core"));
        var batch=new List<string[]>();
        foreach(var row in CoreFiles){
            if(Matches(Path.Combine(prior,row[0]),row[3],null,false))FetchCore(client,url,batch);
            else batch.Add(row);
        }
        FetchCore(client,url,batch);
        foreach(var row in Rows.Where(r=>selected.Contains(r[0]))){
            string path=DataPath(prior,row[1]);
            if(Matches(path,row[3],row[4],path.EndsWith(".gz")))continue;
            string target=Path.Combine(Media,row[1]);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            using(var response=client.GetAsync(row[5],HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult()){
                response.EnsureSuccessStatusCode();
                using(var input=response.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                    Transfer(input,target,row,n=>{},CancellationToken.None);
            }
        }
        // On a shared drive, the downloaded files now also occupy space.
        if(new DriveInfo(Path.GetPathRoot(prior)).AvailableFreeSpace<Core+SelectedBytes(selected)+Reserve)
            throw new IOException("설치 공간이 부족합니다. 필요한 공간 "+Units(Core+SelectedBytes(selected)+Reserve));
    }
    static int UpdateMain(string[] args){
        try{
            if(args.Length!=1||(args[0]!="--prepare"&&args[0]!="--apply"))return 2;
            string root=Registry.GetValue(@"HKEY_CURRENT_USER\"+InstallKey,"InstallLocation",null) as string;
            if(String.IsNullOrEmpty(root)||!File.Exists(Path.Combine(root,"Launcher.exe")))return 2;
            using(var mutex=new Mutex(false,@"Local\InoRobotDesktopSetup")){
                if(!mutex.WaitOne(0))return 2;
                string prior=InstalledApp.Latest(root);
                if(prior==null)return 2;
                string version=Path.GetFileName(prior);
                if(ParseVersion(version)==null||!IsOlderVersion(ParseVersion(version),ParseVersion(Build.Version))||
                    FileVersionInfo.GetVersionInfo(Path.Combine(prior,"InoRobot.exe")).ProductVersion!=version)return 2;
                var groups=File.ReadAllText(Path.Combine(prior,"groups.json"));
                string[] selected=Keys.Where(k=>groups.Contains("\""+k+"\"")).ToArray();
                if(groups.Trim()!="["+String.Join(",",selected.Select(k=>"\""+k+"\""))+"]")
                    throw new InvalidDataException("설치 자료 선택 정보를 확인할 수 없습니다.");
                if(args[0]=="--prepare"){
                    using(var client=new HttpClient()){
                        client.DefaultRequestHeaders.UserAgent.ParseAdd("InoRobotAssistant/"+Build.Version);
                        Prepare(prior,selected,client,"https://github.com/hois56/InoRobotAssistant/releases/download/desktop-v"+Build.Version+"/desktop.bin");
                    }
                }else{
                    using(File.Open(Path.Combine(prior,"InoRobot.exe"),FileMode.Open,FileAccess.Read,FileShare.None)){}
                    if(Same(root,DefaultRoot)&&!InstallWorker.IsAdmin())InstallWorker.Run(selected,null,CancellationToken.None);
                    else Install(root,selected,Media,null,CancellationToken.None);
                }
            }
            return 0;
        }catch(Exception ex){
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"error.txt"),ex.GetBaseException().Message);
            return 1;
        }
    }
#endif
}
