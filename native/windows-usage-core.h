// Small platform-independent pieces shared by the Windows sampler and its tests.
#pragma once
#include <algorithm>
#include <cstdint>
#include <map>
#include <string>
#include <string_view>
namespace ChronicleUsage {
struct Command { std::string name; int titles = -1, idle = -1, sites = -1, locked = -1; };
inline bool ParseCommand(const std::string& line, Command& out) {
  if (line.size() > 4096) return false;
  size_t p = 0; std::map<std::string, std::string> fields; std::map<std::string, char> types;
  auto ws = [&] { while (p < line.size() && (line[p]==' ' || line[p]=='\t' || line[p]=='\r' || line[p]=='\n')) ++p; };
  auto quoted = [&](std::string& s) {
    if (p >= line.size() || line[p++] != '"') return false;
    while (p < line.size() && line[p]!='"') {
      // Commands have ASCII protocol names, never free text or escaping.
      unsigned char c = line[p++]; if (c < 32 || c > 126 || c == '\\') return false; s += char(c);
    }
    return p < line.size() && line[p++] == '"';
  };
  ws(); if (p>=line.size() || line[p++]!='{') return false;
  ws(); while (p < line.size() && line[p]!='}') {
    std::string key, value; if (!quoted(key)) return false; ws();
    if (p>=line.size() || line[p++]!=':') return false; ws();
    char type='n';
    if (p<line.size() && line[p]=='"') { if (!quoted(value)) return false; type='s'; }
    else { size_t start=p; while(p<line.size() && ((line[p]>='0'&&line[p]<='9')||(line[p]>='a'&&line[p]<='z'))) ++p; value=line.substr(start,p-start); if(value=="true"||value=="false")type='b'; }
    if(value.empty() || fields.count(key)) return false; fields[key]=value; types[key]=type; ws();
    if(p<line.size() && line[p]==',') {++p;ws();if(p>=line.size()||line[p]=='}')return false;} else break;
  }
  if(p>=line.size() || line[p++]!='}')return false;ws();if(p!=line.size())return false;
  if(!fields.count("command")||types["command"]!='s')return false;
  Command c;c.name=fields["command"];
  if(c.name!="configure"&&c.name!="sample"&&c.name!="stop"&&c.name!="request-title-permission")return false;
  for(const auto& kv:fields){
    if(kv.first=="command")continue;
    if(kv.first=="captureTitles"||kv.first=="captureSites"||kv.first=="locked") {
      if(types[kv.first]!='b'||(kv.second!="true"&&kv.second!="false"))return false;
      if(kv.first=="captureTitles")c.titles=kv.second=="true"?1:0;
      if(kv.first=="captureSites")c.sites=kv.second=="true"?1:0;
      if(kv.first=="locked")c.locked=kv.second=="true"?1:0;
    } else if(kv.first=="idleThreshold") {
      if(types[kv.first]!='n'||kv.second.size()>4||!std::all_of(kv.second.begin(),kv.second.end(),[](char x){return x>='0'&&x<='9';}))return false;
      c.idle=0;for(char x:kv.second)c.idle=c.idle*10+x-'0';c.idle=std::max(30,std::min(3600,c.idle));
    } else return false;
  }
  out=c;return true;
}
inline std::string JSONString(const std::string& value) {
  static const char hex[]="0123456789abcdef";std::string out="\"";
  for(unsigned char c:value){if(c=='"'||c=='\\'){out+='\\';out+=char(c);}else if(c<32){out+="\\u00";out+=hex[c>>4];out+=hex[c&15];}else out+=char(c);}return out+'"';
}
// 输入仅限浏览器顶层文档给出的规范 URL。只复制 ASCII 主机，绝不保留后面的路径等内容。
inline std::string DocumentHost(std::wstring_view url) {
  if(url.substr(0,8)==L"https://")url.remove_prefix(8);
  else if(url.substr(0,7)==L"http://")url.remove_prefix(7);
  else return {};
  auto authority=url.substr(0,url.find_first_of(L"/?#"));
  if(authority.empty()||authority.size()>260||authority.find(L'@')!=url.npos)return {};
  const size_t colon=authority.find(L':');
  if(colon!=url.npos){
    const auto port=authority.substr(colon+1);
    if(port.empty()||port.size()>5)return {};
    unsigned value=0;
    for(wchar_t c:port){if(c<L'0'||c>L'9')return {};value=value*10+unsigned(c-L'0');}
    if(!value||value>65535)return {};
    authority=authority.substr(0,colon);
  }
  if(!authority.empty()&&authority.back()==L'.')authority.remove_suffix(1);
  if(authority.empty()||authority.size()>253)return {};
  std::string host;
  size_t label=0;
  for(wchar_t c:authority){
    if(c>=L'A'&&c<=L'Z')c+=L'a'-L'A';
    if(c==L'.'){
      if(host.size()==label||host.back()=='-')return {};
      label=host.size()+1;
    }else{
      const bool alnum=(c>=L'a'&&c<=L'z')||(c>=L'0'&&c<=L'9');
      if(host.size()-label>=63||(!alnum&&(c!=L'-'||host.size()==label)))return {};
    }
    host+=char(c);
  }
  if(!label||host.back()=='-'||host.size()-label<2)return {};
  const auto tld=host.substr(label);
  if(tld.compare(0,4,"xn--")!=0&&!std::all_of(tld.begin(),tld.end(),[](char c){return c>='a'&&c<='z';}))return {};
  for(const char* suffix:{"localhost","local","localdomain","internal","intranet","lan","home","corp","onion","arpa","alt","test","example","invalid"})
    if(tld==suffix)return {};
  return host;
}
// 只利用本来获准采集的标题。没有标题权限时不额外读取，也不保证能识别隐身模式。
inline bool PrivateCaption(std::string caption) {
  for(char& c:caption)if(c>='A'&&c<='Z')c+='a'-'A';
  for(const char* marker:{"incognito","inprivate","无痕","無痕","隐身","隱身"})
    if(caption.find(marker)!=std::string::npos)return true;
  return false;
}
struct State {
  bool captureTitles=false, locked=false, lockKnown=false, sleeping=false, disconnected=false;
  bool captureSites=false, parentLocked=false;
  int display=-1, idleThreshold=180;
  void configure(const Command& c){
    if(c.titles>=0)captureTitles=c.titles==1;
    if(c.idle>=0)idleThreshold=c.idle;
    captureSites=c.sites==1;
    if(c.locked>=0)parentLocked=c.locked==1;
  }
  bool mayReadApplication() const{return !locked&&!sleeping&&!disconnected&&display!=0;}
  bool mayReadTitle(double idle) const{return captureTitles&&mayReadApplication()&&idle>=0&&idle<idleThreshold;}
  bool mayReadSite(double idle,bool idleKnown,const std::string& app,const std::string& caption) const{
    return captureSites&&app=="win32:chrome.exe"&&mayReadApplication()&&lockKnown&&!parentLocked&&display>0&&
           idleKnown&&idle>=0&&idle<idleThreshold&&!PrivateCaption(caption);
  }
  const char* displayName()const{return display==0?"off":display>0?"on":"unknown";}
};
inline uint32_t IdleMillis(uint32_t now,uint32_t last){return now-last;} // documented DWORD tick rollover
}
