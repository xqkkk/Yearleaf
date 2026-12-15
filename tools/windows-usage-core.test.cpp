#include "../native/windows-usage-core.h"
#include <cassert>
#include <iostream>
using namespace ChronicleUsage;
static void TestSitePrivacy(){
 const std::string chrome="win32:chrome.exe";
 Command command;
 State state;state.lockKnown=true;state.display=1;
 assert(!state.mayReadSite(0,true,chrome,""));
 assert(ParseCommand(R"({"command":"configure","captureSites":true,"captureTitles":false,"idleThreshold":45})",command));
 state.configure(command);
 assert(state.mayReadSite(0,true,chrome,"")&&!state.mayReadTitle(0));
 assert(!state.mayReadSite(45,true,chrome,"")&&!state.mayReadSite(-1,true,chrome,""));
 assert(!state.mayReadSite(0,false,chrome,""));
 for(const auto* app:{"","chrome.exe","win32:msedge.exe","win32:chrome.exe.tmp","win32:firefox.exe","appx:chrome.exe"})
   assert(!state.mayReadSite(0,true,app,""));
 for(const auto* caption:{"Google Chrome - Incognito","无痕窗口","無痕式視窗","隐身模式"})
   assert(!state.mayReadSite(0,true,chrome,caption));
 state.locked=true;assert(!state.mayReadSite(1,true,chrome,""));state.locked=false;
 state.lockKnown=false;assert(!state.mayReadSite(1,true,chrome,""));state.lockKnown=true;
 state.sleeping=true;assert(!state.mayReadSite(1,true,chrome,""));state.sleeping=false;
 state.disconnected=true;assert(!state.mayReadSite(1,true,chrome,""));state.disconnected=false;
 state.display=0;assert(!state.mayReadSite(1,true,chrome,""));state.display=-1;assert(!state.mayReadSite(1,true,chrome,""));state.display=1;
 assert(ParseCommand(R"({"command":"configure","captureSites":true,"locked":true})",command));
 state.configure(command);assert(!state.mayReadSite(1,true,chrome,""));
 assert(ParseCommand(R"({"command":"configure","captureSites":false,"captureTitles":true,"locked":false})",command));
 state.configure(command);assert(!state.mayReadSite(0,true,chrome,"")&&state.mayReadTitle(0));
 assert(!ParseCommand(R"({"command":"configure","captureSites":"true"})",command));
 assert(!ParseCommand(R"({"command":"configure","captureSites":1})",command));
 assert(!ParseCommand(R"({"command":"configure","captureSites":true,"captureSites":false})",command));
 assert(DocumentHost(L"https://News.Example.COM:8543/a/b?param=内容#fragment")=="news.example.com");
 assert(DocumentHost(L"http://example.com.")=="example.com");
 assert(DocumentHost(L"https://example.com?redirect=https://other.example.com")=="example.com");
 assert(DocumentHost(L"https://my-site.xn--p1ai#fragment")=="my-site.xn--p1ai");
 assert(DocumentHost(L"https://xn--bcher-kva.de:65535/")=="xn--bcher-kva.de");
 for(const auto* invalid:{L"",L"https://",L"file://example.com/file",L"chrome://settings",L"chrome-extension://test.site",
     L"view-source:https://example.com",L"example.com",L"//example.com",L"search words",L"https://127.0.0.1",L"http://[::1]",
     L"http://192.168.1.1:8080",L"http://localhost:123",L"http://my.lan",L"https://server.internal",L"http://local.test",
     L"http://user@example.com",L"https://user:pass@example.com",L"https://host.localhost",L"http://.site",L"http://host..site",
     L"http://-bad.site",L"https://bad-.site",L"http://bad_name.site",L"http://host.a",L"http://host.12",L"https://host.xn--",
     L"https://host.中文",L"http://example.com:abc",L"http://example.com:65536",L"https://example.com:1:2",L"http://example.com:",
     L"http://example.com\\other.site",L"http://ex%61mple.com",L"https://example .com",L"https://example.com\r\npath"})
   assert(DocumentHost(invalid).empty());
 const std::wstring part(63,L'a');
 assert(DocumentHost(L"https://"+part+L".com/").size()==67);
 assert(DocumentHost(L"https://"+part+L"b.com/").empty());
 const std::wstring domain=part+L"."+part+L"."+part+L"."+std::wstring(61,L'b');
 assert(DocumentHost(L"https://"+domain).size()==253);
 assert(DocumentHost(L"https://"+domain+L"x").empty());
}
int main(){
 TestSitePrivacy();
 Command c;assert(ParseCommand("{\"command\":\"configure\",\"captureTitles\":true,\"locked\":false,\"idleThreshold\":60}",c));
 State s;s.configure(c);assert(s.captureTitles);assert(s.idleThreshold==60);assert(s.mayReadTitle(59));assert(!s.mayReadTitle(60));
 s.locked=true;assert(!s.mayReadTitle(0));assert(!s.mayReadApplication());s.locked=false;
 s.display=0;assert(std::string(s.displayName())=="off");assert(!s.mayReadTitle(0));s.display=2;assert(std::string(s.displayName())=="on");assert(s.mayReadTitle(0));
 s.sleeping=true;assert(!s.mayReadTitle(0));s.sleeping=false;s.disconnected=true;assert(!s.mayReadTitle(0));s.disconnected=false;
 assert(ParseCommand("{\"command\":\"configure\",\"captureTitles\":false}",c));s.configure(c);assert(!s.mayReadTitle(0));assert(s.mayReadApplication());assert(s.idleThreshold==60);
 assert(!ParseCommand("{\"command\":\"stop\",\"command\":\"sample\"}",c));assert(!ParseCommand("{\"command\":\"stop\",}",c));assert(!ParseCommand("{\"command\":\"sample\"}junk",c));assert(!ParseCommand("{\"command\":\"shell\"}",c));assert(!ParseCommand("{\"command\":\"configure\",\"captureTitles\":1}",c));assert(!ParseCommand("{\"command\":stop}",c));assert(!ParseCommand("{\"command\":\"configure\",\"captureTitles\":\"true\"}",c));assert(!ParseCommand(std::string(5000,' '),c));assert(!ParseCommand("{\"command\":\"configure\",\"idleThreshold\":1e9}",c));
 assert(ParseCommand("{\"command\":\"configure\",\"idleThreshold\":1}",c));assert(c.idle==30);assert(ParseCommand("{\"command\":\"configure\",\"idleThreshold\":9999}",c));assert(c.idle==3600);
 assert(JSONString("a\"b\\c\n\t")=="\"a\\\"b\\\\c\\u000a\\u0009\"");assert(JSONString("Synthetic UTF-8 \xe5\x90\x88")=="\"Synthetic UTF-8 \xe5\x90\x88\"");
 assert(IdleMillis(100,0xfffffff0)==116);assert(IdleMillis(1000,900)==100);
 std::cout << "Windows capture core: protocol, site privacy, session/power states and tick rollover passed\n";
}
