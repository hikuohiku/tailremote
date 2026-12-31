#include "input/tr_touchpad_uinput.h"

#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <linux/uinput.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

enum {
    TR_TP_MAX_X  = 16000,
    TR_TP_MAX_Y  = 11500,
    TR_TP_RES_MM = 100,
    TR_TP_CX     = 8000,
    TR_TP_CY     = 5750,
    TR_TP_D_INIT = 2000,
    TR_TP_D_BASE = 2250,
};

static bool setup_abs_axis(int fd, uint16_t code, int32_t min_v, int32_t max_v, int32_t res) {
    if (ioctl(fd, UI_SET_ABSBIT, code) < 0) return false;
    struct uinput_abs_setup cfg;
    memset(&cfg, 0, sizeof(cfg));
    cfg.code = code;
    cfg.absinfo.minimum = min_v;
    cfg.absinfo.maximum = max_v;
    cfg.absinfo.resolution = res;
    return ioctl(fd, UI_ABS_SETUP, &cfg) == 0;
}

static void push_ev(struct input_event *evs, size_t *n, uint16_t type, uint16_t code, int32_t value) {
    struct input_event *e = &evs[*n];
    memset(e, 0, sizeof(*e));
    e->type = type;
    e->code = code;
    e->value = value;
    (*n)++;
}

static bool write_frame(const tr_touchpad_uinput_t *tp, const struct input_event *evs, size_t n) {
    if (!tp->has_fd || tp->fd < 0 || n == 0) return false;
    const uint8_t *ptr = (const uint8_t *)evs;
    size_t rem = n * sizeof(evs[0]);
    while (rem > 0) {
        ssize_t wr = write(tp->fd, ptr, rem);
        if (wr > 0) {
            ptr += (size_t)wr;
            rem -= (size_t)wr;
        } else if (wr < 0 && errno == EINTR) {
            continue;
        } else {
            return false;
        }
    }
    return true;
}

static bool emit_span(const tr_touchpad_uinput_t *tp, int32_t half_span) {
    struct input_event evs[8];
    size_t n = 0;
    push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 0);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_X, TR_TP_CX - half_span);
    push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 1);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_X, TR_TP_CX + half_span);
    push_ev(evs, &n, EV_ABS, ABS_X, TR_TP_CX - half_span);
    push_ev(evs, &n, EV_SYN, SYN_REPORT, 0);
    return write_frame(tp, evs, n);
}

void tr_touchpad_uinput_init(tr_touchpad_uinput_t *tp) {
    if (!tp) return;
    memset(tp, 0, sizeof(*tp));
    tp->fd = -1;
    tp->scale = 1.0;
    tp->last_half_span = TR_TP_D_BASE;
    tp->tracking_seq = 10;
    const char *shim = getenv("TAILREMOTE_UINPUT_PINCH");
    if (shim && strcmp(shim, "1") == 0) {
        tp->disabled = true;
    }
}

bool tr_touchpad_uinput_open(tr_touchpad_uinput_t *tp) {
    if (!tp || tp->disabled) return false;
    if (tp->has_fd && tp->fd >= 0) return true;

    int fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) {
        if (errno == EACCES || errno == EPERM || errno == ENOENT) tp->disabled = true;
        return false;
    }

    bool ok =
        ioctl(fd, UI_SET_EVBIT, EV_SYN) == 0 &&
        ioctl(fd, UI_SET_EVBIT, EV_KEY) == 0 &&
        ioctl(fd, UI_SET_EVBIT, EV_ABS) == 0 &&
        ioctl(fd, UI_SET_KEYBIT, BTN_LEFT) == 0 &&
        ioctl(fd, UI_SET_KEYBIT, BTN_TOUCH) == 0 &&
        ioctl(fd, UI_SET_KEYBIT, BTN_TOOL_FINGER) == 0 &&
        ioctl(fd, UI_SET_KEYBIT, BTN_TOOL_DOUBLETAP) == 0 &&
        ioctl(fd, UI_SET_KEYBIT, BTN_TOOL_TRIPLETAP) == 0 &&
        ioctl(fd, UI_SET_PROPBIT, INPUT_PROP_POINTER) == 0 &&
        ioctl(fd, UI_SET_PROPBIT, INPUT_PROP_BUTTONPAD) == 0 &&
        setup_abs_axis(fd, ABS_X, 0, TR_TP_MAX_X, TR_TP_RES_MM) &&
        setup_abs_axis(fd, ABS_Y, 0, TR_TP_MAX_Y, TR_TP_RES_MM) &&
        setup_abs_axis(fd, ABS_MT_SLOT, 0, 4, 0) &&
        setup_abs_axis(fd, ABS_MT_TRACKING_ID, 0, 65535, 0) &&
        setup_abs_axis(fd, ABS_MT_POSITION_X, 0, TR_TP_MAX_X, TR_TP_RES_MM) &&
        setup_abs_axis(fd, ABS_MT_POSITION_Y, 0, TR_TP_MAX_Y, TR_TP_RES_MM);

    if (ok) {
        struct uinput_setup usetup;
        memset(&usetup, 0, sizeof(usetup));
        usetup.id.bustype = BUS_USB;
        usetup.id.vendor = 0x1d6b;
        usetup.id.product = 0x010a;
        usetup.id.version = 1;
        static const char k_name[] = "TailRemote Virtual Touchpad";
        memcpy(usetup.name, k_name, sizeof(k_name));
        ok = ioctl(fd, UI_DEV_SETUP, &usetup) == 0 &&
             ioctl(fd, UI_DEV_CREATE) == 0;
    }

    if (!ok) {
        close(fd);
        tp->disabled = true;
        return false;
    }

    tp->fd = fd;
    tp->has_fd = true;
    return true;
}

void tr_touchpad_uinput_destroy(tr_touchpad_uinput_t *tp) {
    if (!tp) return;
    tr_touchpad_uinput_pinch_end(tp);
    if (tp->has_fd && tp->fd >= 0) {
        (void)ioctl(tp->fd, UI_DEV_DESTROY);
        close(tp->fd);
    }
    tp->fd = -1;
    tp->has_fd = false;
}

bool tr_touchpad_uinput_pinch_begin(tr_touchpad_uinput_t *tp) {
    if (!tp) return false;
    if (tp->touching) return true;
    if (!tr_touchpad_uinput_open(tp)) return false;

    tp->tracking_seq += 2;
    if (tp->tracking_seq > 30000) tp->tracking_seq = 10;
    const int32_t id0 = tp->tracking_seq;
    const int32_t id1 = tp->tracking_seq + 1;

    struct input_event evs[16];
    size_t n = 0;
    push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 0);
    push_ev(evs, &n, EV_ABS, ABS_MT_TRACKING_ID, id0);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_X, TR_TP_CX - TR_TP_D_INIT);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_Y, TR_TP_CY);
    push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 1);
    push_ev(evs, &n, EV_ABS, ABS_MT_TRACKING_ID, id1);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_X, TR_TP_CX + TR_TP_D_INIT);
    push_ev(evs, &n, EV_ABS, ABS_MT_POSITION_Y, TR_TP_CY);
    push_ev(evs, &n, EV_KEY, BTN_TOUCH, 1);
    push_ev(evs, &n, EV_KEY, BTN_TOOL_DOUBLETAP, 1);
    push_ev(evs, &n, EV_ABS, ABS_X, TR_TP_CX - TR_TP_D_INIT);
    push_ev(evs, &n, EV_ABS, ABS_Y, TR_TP_CY);
    push_ev(evs, &n, EV_SYN, SYN_REPORT, 0);
    if (!write_frame(tp, evs, n)) return false;

    if (!emit_span(tp, TR_TP_D_BASE)) return false;
    if (!emit_span(tp, TR_TP_D_BASE + 1)) return false;

    tp->touching = true;
    tp->scale = 1.0;
    tp->last_half_span = TR_TP_D_BASE + 1;
    return true;
}

void tr_touchpad_uinput_pinch_end(tr_touchpad_uinput_t *tp) {
    if (!tp || !tp->touching) return;
    if (tp->has_fd && tp->fd >= 0) {
        struct input_event evs[8];
        size_t n = 0;
        push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 0);
        push_ev(evs, &n, EV_ABS, ABS_MT_TRACKING_ID, -1);
        push_ev(evs, &n, EV_ABS, ABS_MT_SLOT, 1);
        push_ev(evs, &n, EV_ABS, ABS_MT_TRACKING_ID, -1);
        push_ev(evs, &n, EV_KEY, BTN_TOUCH, 0);
        push_ev(evs, &n, EV_KEY, BTN_TOOL_DOUBLETAP, 0);
        push_ev(evs, &n, EV_SYN, SYN_REPORT, 0);
        (void)write_frame(tp, evs, n);
    }
    tp->touching = false;
    tp->scale = 1.0;
}

bool tr_touchpad_uinput_pinch_update(tr_touchpad_uinput_t *tp, double amount) {
    if (!tp) return false;
    if (!tp->touching && !tr_touchpad_uinput_pinch_begin(tp)) return false;
    if (!isfinite(amount) || amount == 0.0) return true;

    if (amount < -2.0) amount = -2.0;
    if (amount >  2.0) amount =  2.0;
    const double factor = (amount > -0.5 && amount < 0.5) ? (1.0 + amount) : exp(amount);
    double next = tp->scale * factor;
    if (next > 3.40 || next < 0.14) {
        tr_touchpad_uinput_pinch_end(tp);
        if (!tr_touchpad_uinput_pinch_begin(tp)) return false;
        next = factor;
        if (next > 3.40) next = 3.40;
        if (next < 0.14) next = 0.14;
    }

    tp->scale = next;
    int32_t half_span = (int32_t)llround((double)TR_TP_D_BASE * tp->scale);
    if (half_span < 250) half_span = 250;
    if (half_span > 7750) half_span = 7750;
    if (half_span != tp->last_half_span) {
        tp->last_half_span = half_span;
        return emit_span(tp, half_span);
    }
    return true;
}
