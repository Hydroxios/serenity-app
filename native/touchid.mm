// Touch ID inside our own window (LAAuthenticationView, macOS 12+), without the system dialog.
// All entry points run on the Electron main thread, which is also the AppKit main thread.
#import <Cocoa/Cocoa.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <LocalAuthenticationEmbeddedUI/LocalAuthenticationEmbeddedUI.h>
#include <node_api.h>
#include <cstring>

static LAContext *currentContext = nil;
static NSView *currentView = nil;

static void Clear() {
  [currentView removeFromSuperview];
  currentView = nil;
  LAContext *context = currentContext;
  currentContext = nil;
  [context invalidate];
}

static void Place(NSView *parent, double x, double y, double width, double height) {
  if (!currentView || !parent) return;
  NSSize size = currentView.fittingSize;
  if (size.width < 1 || size.height < 1) size = NSMakeSize(width, height);
  CGFloat top = y + (height - size.height) / 2;
  CGFloat originY = parent.isFlipped ? top : parent.bounds.size.height - top - size.height;
  currentView.frame = NSMakeRect(x + (width - size.width) / 2, originY, size.width, size.height);
}

// macOS only draws the symbol at fixed sizes: take the largest one that fits.
static const NSControlSize kSizes[] = { NSControlSizeLarge, NSControlSizeRegular, NSControlSizeSmall, NSControlSizeMini };

API_AVAILABLE(macos(12.0))
static LAAuthenticationView *FittingView(LAContext *context, double width, double height) {
  for (NSControlSize size : kSizes) {
    NSSize measured = [[LAAuthenticationView alloc] initWithContext:[[LAContext alloc] init] controlSize:size].fittingSize;
    if (measured.width >= 1 && measured.width <= width && measured.height <= height) {
      return [[LAAuthenticationView alloc] initWithContext:context controlSize:size];
    }
  }
  return [[LAAuthenticationView alloc] initWithContext:context controlSize:NSControlSizeSmall];
}

static bool ReadRect(napi_env env, napi_value *args, double *rect) {
  for (int i = 0; i < 4; i++) if (napi_get_value_double(env, args[i], &rect[i]) != napi_ok) return false;
  return true;
}

static napi_value MakeBool(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

static napi_value Available(napi_env env, napi_callback_info) {
  if (@available(macOS 12.0, *)) {
    LAContext *context = [[LAContext alloc] init];
    return MakeBool(env, [context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:nil]);
  }
  return MakeBool(env, false);
}

static void Deliver(napi_env env, napi_value callback, void *, void *data) {
  long *code = static_cast<long *>(data);
  if (env && callback) {
    napi_value undefined, argument;
    napi_get_undefined(env, &undefined);
    napi_create_int64(env, *code, &argument);
    napi_call_function(env, undefined, callback, 1, &argument, nullptr);
  }
  delete code;
}

// start(windowHandle, x, y, width, height, callback(code)) -> started. Code 0 is a success.
static napi_value Start(napi_env env, napi_callback_info info) {
  size_t count = 6;
  napi_value args[6];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  void *bytes = nullptr;
  size_t length = 0;
  double rect[4];
  if (count < 6 || napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void *)
      || !ReadRect(env, args + 1, rect)) return MakeBool(env, false);
  if (@available(macOS 12.0, *)) {
    void *pointer = nullptr;
    std::memcpy(&pointer, bytes, sizeof(pointer));
    NSView *parent = (__bridge NSView *)pointer;
    if (!parent) return MakeBool(env, false);

    napi_value name;
    napi_threadsafe_function deliver;
    napi_create_string_utf8(env, "serenity-touchid", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, args[5], nullptr, name, 0, 1, nullptr, nullptr, nullptr, Deliver, &deliver) != napi_ok) {
      return MakeBool(env, false);
    }
    napi_unref_threadsafe_function(env, deliver);

    Clear();
    LAContext *context = [[LAContext alloc] init];
    LAAuthenticationView *view = FittingView(context, rect[2], rect[3]);
    view.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    currentContext = context;
    currentView = view;
    [parent addSubview:view positioned:NSWindowAbove relativeTo:nil];
    Place(parent, rect[0], rect[1], rect[2], rect[3]);
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
            localizedReason:@"déverrouiller Serenity"
                      reply:^(BOOL success, NSError *error) {
      long code = success ? 0 : (error && error.code != 0 ? static_cast<long>(error.code) : -1);
      long *data = new long(code);
      if (napi_call_threadsafe_function(deliver, data, napi_tsfn_nonblocking) != napi_ok) delete data;
      napi_release_threadsafe_function(deliver, napi_tsfn_release);
    }];
    return MakeBool(env, true);
  }
  return MakeBool(env, false);
}

static napi_value Move(napi_env env, napi_callback_info info) {
  size_t count = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  double rect[4];
  if (count == 4 && ReadRect(env, args, rect)) Place(currentView.superview, rect[0], rect[1], rect[2], rect[3]);
  return nullptr;
}

// Symbol sizes from large to mini, for the tests.
static napi_value Sizes(napi_env env, napi_callback_info) {
  napi_value list;
  napi_create_array(env, &list);
  if (@available(macOS 12.0, *)) {
    uint32_t index = 0;
    for (NSControlSize size : kSizes) {
      napi_value width;
      napi_create_double(env, [[LAAuthenticationView alloc] initWithContext:[[LAContext alloc] init] controlSize:size].fittingSize.width, &width);
      napi_set_element(env, list, index++, width);
    }
  }
  return list;
}

static napi_value Stop(napi_env, napi_callback_info) {
  Clear();
  return nullptr;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    { "available", nullptr, Available, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "move", nullptr, Move, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "sizes", nullptr, Sizes, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "stop", nullptr, Stop, nullptr, nullptr, nullptr, napi_default, nullptr },
  };
  napi_define_properties(env, exports, 5, properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
