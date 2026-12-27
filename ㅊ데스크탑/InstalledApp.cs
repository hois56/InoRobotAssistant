using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

// Launcher and update setup must agree on the version that actually runs.
static class InstalledApp {
    static readonly string[] Required={
        "InoRobot.exe","node.exe","WebView2Loader.dll","Microsoft.Web.WebView2.Core.dll",
        "Microsoft.Web.WebView2.WinForms.dll","bridge/InoRobotVirtualControllerBridge.exe",
        "tools/desktop-bridge.cjs","tools/serve-local.cjs","tools/routes.cjs","tools/serve-video.cjs",
        "tools/virtual-vision-server.cjs","tools/virtual-vision-protocols.cjs","tools/collaboration-server.cjs",
        "groups.json","packed.json","0_Home/ko/index.html","shared/offline.js"
    };
    static Tuple<Version,long> Rank(string dir){
        var name=Path.GetFileName(dir);
        var match=Regex.Match(name,@"^(\d+\.\d+\.\d+)(?:-?b(?:eta\.?)?(\d+))?\z");
        Version version;
        int beta=0;
        if(!match.Success||!Version.TryParse(match.Groups[1].Value,out version)||
           (match.Groups[2].Success&&!int.TryParse(match.Groups[2].Value,out beta)))return null;
        try{
            var ready=Path.Combine(dir,"ready");
            if((File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0||
               !File.Exists(ready)||new FileInfo(ready).Length>128||File.ReadAllText(ready).Trim()!=name||
               !Required.All(f=>File.Exists(Path.Combine(dir,f))))return null;
        }catch(IOException){return null;}catch(UnauthorizedAccessException){return null;}
        return Tuple.Create(version,match.Groups[2].Success?(long)beta:long.MaxValue);
    }
    internal static string Latest(string root){
        return Directory.EnumerateDirectories(root).Select(dir=>new {dir,rank=Rank(dir)})
            .Where(x=>x.rank!=null).OrderByDescending(x=>x.rank.Item1).ThenByDescending(x=>x.rank.Item2)
            .Select(x=>x.dir).FirstOrDefault();
    }
}
