#pragma once

#include <stdbool.h>
#include <stdint.h>

typedef struct tr_touchpad_uinput {
    int fd;
    bool has_fd;
    bool disabled;
    bool touching;
    double scale;
    int32_t last_half_span;
    int32_t tracking_seq;
} tr_touchpad_uinput_t;

void tr_touchpad_uinput_init(tr_touchpad_uinput_t *tp);
bool tr_touchpad_uinput_open(tr_touchpad_uinput_t *tp);
void tr_touchpad_uinput_destroy(tr_touchpad_uinput_t *tp);
bool tr_touchpad_uinput_pinch_begin(tr_touchpad_uinput_t *tp);
bool tr_touchpad_uinput_pinch_update(tr_touchpad_uinput_t *tp, double amount);
void tr_touchpad_uinput_pinch_end(tr_touchpad_uinput_t *tp);
