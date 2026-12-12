package com.camtube.webapp;

/** 4x2 Standard Horizontal Card "Cam Tube Music" widget preset. */
public class CamTubeWidget4x2Provider extends CamTubePlaybackWidgetProvider {
    @Override
    protected int getDefaultLayoutResId() {
        return R.layout.widget_playback_card_wide;
    }
}
