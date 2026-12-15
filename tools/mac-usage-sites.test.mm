// CPU-only tests. No NSApplication, NSWorkspace, real AX objects or user profiles.
// xcrun clang++ -std=c++17 -fobjc-arc -mmacosx-version-min=12.0 -framework AppKit -framework ApplicationServices -framework IOKit tools/mac-usage-sites.test.mm -o /tmp/suishi-sites-test
#define main SuishiSamplerMain
#import "../native/usage-capture.mm"
#undef main

#include <cassert>
#include <initializer_list>

// A synthetic Chrome window with a focused link inside a frame. Only the
// outer document's URL identifies this tab. Background windows and address-bar
// input are unavailable to this reader by construction.
struct SyntheticProbe {
  NSString *window = @"window";
  NSString *focus = @"link";
  id document = nil;
  id url = [NSURL URLWithString:@"https://News.Example.com:443/latest?draft=1#section"];
  id changedURL = nil;
  id changedFocus = nil;
  int urlReads = 0, focusReads = 0, parentReads = 0;
  NSDictionary *parents = @{
    @"link": @[@"AXLink", @"frame"],
    @"frame": @[@"AXWebArea", @"article"],
    @"article": @[@"AXGroup", @"tab"],
    @"tab": @[@"AXWebArea", @"window"],
    @"omnibox": @[@"AXTextField", @"toolbar"],
    @"toolbar": @[@"AXToolbar", @"window"],
    @"stale": @[@"AXWebArea", @"backgroundWindow"],
    @"cycle": @[@"AXGroup", @"cycle"]
  };
  id attribute(id node, CFStringRef field) {
    assert(node);
    if ([node isEqual:@"app"]) {
      if (CFEqual(field, kAXFocusedWindowAttribute)) return window;
      assert(CFEqual(field, kAXFocusedUIElementAttribute));
      return ++focusReads > 1 && changedFocus ? changedFocus : focus;
    }
    if ([node isEqual:@"window"]) {
      if (CFEqual(field, kAXRoleAttribute)) return @"AXWindow";
      assert(CFEqual(field, kAXDocumentAttribute));
      return document;
    }
    // If this triggers, the probe has read a link or background tab.
    assert([node isEqual:@"tab"] && CFEqual(field, kAXURLAttribute));
    return ++urlReads > 1 && changedURL ? changedURL : url;
  }
  NSArray *ancestry(id node) {
    assert(++parentReads <= 16);
    return parents[node];
  }
  NSString *read() {
    urlReads = focusReads = parentReads = 0;
    return LoadedPageHost(*this, @"app", @"window");
  }
};

// Suppress the real sampler completely, including its initializer.
@interface SyntheticCapture : UsageCapture
@end
@implementation SyntheticCapture
- (void)sample:(NSString *)reason { assert([reason isEqual:@"configuration"]); }
@end

int main() {
  @autoreleasepool {
    // Exercise the same JSON bool types that the parent's protocol sends.
    SyntheticCapture *capture = [SyntheticCapture alloc];
    assert(!capture.captureSites && !capture.captureTitles);
    for (NSString *s in @[@"true", @"false", @"1", @"null", @"\"true\""]) {
      NSData *data = [[NSString stringWithFormat:@"{\"command\":\"configure\",\"captureSites\":%@}",s] dataUsingEncoding:NSUTF8StringEncoding];
      [capture command:[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]];
      assert(capture.captureSites == [s isEqual:@"true"] && !capture.captureTitles);
    }
    for (NSString *bundle in @[@"com.google.Chrome", @"com.google.Chrome.beta", @"com.google.Chrome.dev", @"com.google.Chrome.canary"])
      assert(MayReadSite(YES,YES,bundle,42,YES,NO,NO,@"on",0,180));
    for (NSString *bundle in @[@"Google Chrome", @"org.chromium.Chromium", @"com.google.Chrome.helper", @"com.google.Chrome.beta.helper", @""])
      assert(!IsChrome(bundle));
    auto allow = [](BOOL enabled, BOOL trusted, BOOL active, BOOL locked, BOOL sleeping, NSString *display, double idle) {
      return MayReadSite(enabled,trusted,@"com.google.Chrome",42,active,locked,sleeping,display,idle,180);
    };
    assert(!allow(NO,YES,YES,NO,NO,@"on",0));
    assert(!allow(YES,NO,YES,NO,NO,@"on",0));
    assert(!allow(YES,YES,NO,NO,NO,@"on",0));
    assert(!allow(YES,YES,YES,YES,NO,@"on",0));
    assert(!allow(YES,YES,YES,NO,YES,@"on",0));
    for (NSString *state in @[@"off",@"unknown"]) assert(!allow(YES,YES,YES,NO,NO,state,0));
    for (double idle : {-1., 180., 181., double(NAN), double(INFINITY)}) assert(!allow(YES,YES,YES,NO,NO,@"on",idle));
    assert(HasPrivateMarker(@"Example – Incognito") && HasPrivateMarker(@"示例 - 无痕式窗口"));
    assert(!HasPrivateMarker(@"A normal tab") && !HasPrivateMarker(nil));
    assert([SiteHostname(@"HTTPS://My.Example.COM.:8080/path?q=hidden#fragment") isEqual:@"my.example.com"]);
    assert([SiteHostname(@"http://xn--d1acufc.xn--p1ai") isEqual:@"xn--d1acufc.xn--p1ai"]);
    for (id invalid in @[@"chrome://newtab/",@"about:blank",@"file:///tmp/file",@"ftp://example.com/",@"javascript:void(0)",
        @"example.com", @"https:example.com", @"https:///example.com", @"https://a.b/", @"http://localhost",
        @"https://127.0.0.1", @"http://[::1]/", @"https://example.local", @"https://home.corp", @"https://sub.home.arpa",
        @"https://a.test:0", @"https://a.test:99999", @"https://a.test:", @"https://a.test:bad",
        @"https://name:password@private.example/", @"https://foo.test\\@another.example/",
        @"https://not a.host", @"https://foo%2Etest", @"https://a..example", @"https://a-.test", @"https://xn--a.test",
        @"https://-a.test", @"https://a.test..", @"https://a_b.test", @5, NSNull.null]) assert(!SiteHostname(invalid));
    NSString *label = [@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
    assert(!SiteHostname([NSString stringWithFormat:@"https://%@.test",label]));
    assert(!SiteHostname([@"https://" stringByAppendingString:[@"" stringByPaddingToLength:260 withString:@"ab." startingAtIndex:0]]));
    SyntheticProbe ax;
    ax.document = @"https://old.example/topic";
    assert([ax.read() isEqual:@"old.example"] && ax.parentReads == 0);
    ax.document = @"chrome://settings/";
    assert(!ax.read() && ax.urlReads == 0);
    ax.document = nil;
    assert([ax.read() isEqual:@"news.example.com"] && ax.urlReads==2);
    ax.url = @"https://other.example/private";
    assert([ax.read() isEqual:@"other.example"]);
    ax.changedURL = @"https://new.example/";
    assert(!ax.read());
    ax.changedURL = nil;
    ax.changedFocus = @"omnibox";
    assert(!ax.read());
    ax.changedFocus = nil;
    ax.window = @"another";
    assert(!ax.read());
    ax.window = @"window";
    for (NSString *hidden in @[@"omnibox", @"stale", @"missing", @"cycle"]) {
      ax.focus = hidden;
      assert(!ax.read() && ax.urlReads==0);
    }
    ax.focus = nil;
    assert(!ax.read());
    puts("Mac site sampling: configuration, activity, domain and focus checks passed.");
  }
  return 0;
}
