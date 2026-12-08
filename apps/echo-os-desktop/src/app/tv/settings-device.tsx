import { useState } from "react";
import { Cpu, Tv, Volume2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { TVPreferences } from "@/core/tv/preferences";
import { fetchTVOSState } from "@/core/tv/tv-os";
import { detectHostPlatformLabel } from "./settings-constants";
import { TVConfirm, useTVAction } from "./settings-shared";

export function TVDeviceSettings({
  preferences,
  onSavePreferences,
}: {
  preferences: TVPreferences;
  onSavePreferences: (next: TVPreferences) => void;
}) {
  const action = useTVAction();
  const [confirm, setConfirm] = useState<{
    text: string;
    run: () => Promise<unknown>;
  } | null>(null);

  const controls = useQuery({
    queryKey: ["tv-native-controls"],
    queryFn: async () => {
      if (!window.echo?.systemControls)
        throw new Error("当前环境不支持设备控制");
      return window.echo.systemControls.getState();
    },
    retry: false,
  });
  const info = useQuery({
    queryKey: ["tv-native-info"],
    queryFn: async () => {
      if (!window.echo?.desktop) throw new Error("当前环境不支持设备信息");
      return window.echo.desktop.getSystemInfo();
    },
    retry: false,
  });
  const version = useQuery({
    queryKey: ["tv-native-version"],
    queryFn: async () => window.echo?.app.getVersion() ?? "网页版",
    retry: false,
  });
  const audioSinksQuery = useQuery({
    queryKey: ["tv-audio-sinks"],
    queryFn: async () => {
      const fn = window.echo?.systemControls?.listAudioSinks;
      if (!fn) return { ok: false, sinks: [] };
      return fn();
    },
    retry: false,
  });
  const nativePlayerCaps = useQuery({
    queryKey: ["tv-native-player-caps"],
    queryFn: async () => {
      const fn = window.echo?.nativePlayer?.getCapabilities;
      if (!fn) return { available: false, binaryPath: null, backend: null };
      return fn();
    },
    retry: false,
  });
  const tvOSQuery = useQuery({
    queryKey: ["tv-os-state"],
    queryFn: ({ signal }) => fetchTVOSState(signal),
    retry: false,
  });

  const mpvReady = Boolean(
    nativePlayerCaps.data?.available || tvOSQuery.data?.runtime?.mpv_available,
  );
  const ffmpegReady = Boolean(tvOSQuery.data?.runtime?.ffmpeg_available);
  const cecReady = Boolean(
    controls.data?.cec?.available || tvOSQuery.data?.runtime?.cec_available,
  );
  const voiceRuntime = tvOSQuery.data?.runtime?.voice;

  const apply = async (
    work: () => Promise<{ ok: boolean; error?: string }>,
  ) => {
    const r = await work();
    if (!r.ok) throw new Error(r.error || "设备操作失败");
    await controls.refetch();
  };
  const sinks = audioSinksQuery.data?.sinks ?? [];

  return (
    <section>
      <h3>声音与设备</h3>
      <p>
        Echo OS {version.data} · {detectHostPlatformLabel(info.data?.platform)}
      </p>
      {info.data?.ok && (
        <p>
          {info.data.cpu?.cores} 核 · 内存{" "}
          {Math.round(info.data.memory?.percent ?? 0)}% · 运行{" "}
          {Math.floor((info.data.uptime ?? 0) / 60)} 分钟
        </p>
      )}
      {controls.isError && (
        <p role="alert" className="tv-alert-row">
          <span>设备控制暂不可用</span>
          <button data-tv-focus onClick={() => void controls.refetch()}>
            重试
          </button>
        </p>
      )}
      <div className="tv-settings-row">
        <span>
          系统音量
          <small>
            {controls.data?.audio.available
              ? `${controls.data.audio.volume ?? 0}%`
              : "此设备没有可控制的音量"}
          </small>
        </span>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.audio.available}
          onClick={() =>
            void action.run(
              () =>
                apply(() =>
                  window.echo!.systemControls!.setAudioVolume(
                    Math.max(0, (controls.data!.audio.volume ?? 0) - 10),
                  ),
                ),
              "音量已调整",
            )
          }
        >
          音量减小
        </button>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.audio.available}
          onClick={() =>
            void action.run(
              () =>
                apply(() =>
                  window.echo!.systemControls!.setAudioVolume(
                    Math.min(100, (controls.data!.audio.volume ?? 0) + 10),
                  ),
                ),
              "音量已调整",
            )
          }
        >
          音量增大
        </button>
      </div>
      <div className="tv-settings-row">
        <span>
          显示亮度
          <small>
            {controls.data?.display.available
              ? `${controls.data.display.brightness}%`
              : "此显示设备不支持亮度调节"}
          </small>
        </span>
        {[-10, 10].map((delta) => (
          <button
            key={delta}
            data-tv-focus
            disabled={action.busy || !controls.data?.display.available}
            onClick={() =>
              void action.run(
                () =>
                  apply(() =>
                    window.echo!.systemControls!.setDisplayBrightness(
                      Math.max(
                        0,
                        Math.min(
                          100,
                          (controls.data!.display.brightness ?? 50) + delta,
                        ),
                      ),
                    ),
                  ),
                "亮度已调整",
              )
            }
          >
            {delta < 0 ? "降低亮度" : "提高亮度"}
          </button>
        ))}
      </div>
      <div className="tv-actions">
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.wifi.available}
          onClick={() =>
            setConfirm({
              text: `将${controls.data!.wifi.enabled ? "关闭" : "开启"} Wi-Fi。关闭会中断正在使用该网络的连接。`,
              run: () =>
                apply(() =>
                  window.echo!.systemControls!.setWifiEnabled(
                    !controls.data!.wifi.enabled,
                  ),
                ),
            })
          }
        >
          Wi-Fi {controls.data?.wifi.enabled ? "开" : "关"}
        </button>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.bluetooth.available}
          onClick={() =>
            setConfirm({
              text: `将${controls.data!.bluetooth.enabled ? "关闭" : "开启"}蓝牙。关闭后蓝牙遥控器和音频设备会断开。`,
              run: () =>
                apply(() =>
                  window.echo!.systemControls!.setBluetoothEnabled(
                    !controls.data!.bluetooth.enabled,
                  ),
                ),
            })
          }
        >
          蓝牙 {controls.data?.bluetooth.enabled ? "开" : "关"}
        </button>
        <button
          data-tv-focus
          onClick={() =>
            void Promise.all([
              controls.refetch(),
              info.refetch(),
              audioSinksQuery.refetch(),
              nativePlayerCaps.refetch(),
              tvOSQuery.refetch(),
            ])
          }
        >
          刷新设备状态
        </button>
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Cpu size={16} aria-hidden="true" /> 原生影院解码内核
        </h4>
        <div className="tv-runtime-badges" aria-label="解码内核支持状态">
          <span
            className="tv-plugin-status"
            data-ready={mpvReady ? "true" : "false"}
          >
            {`MPV 硬件解码：${mpvReady ? "已就绪" : "未安装"}`}
          </span>
          <span
            className="tv-plugin-status"
            data-ready={ffmpegReady ? "true" : "false"}
          >
            {`FFmpeg 转码：${ffmpegReady ? "已就绪" : "未检测到"}`}
          </span>
          <span
            className="tv-plugin-status"
            data-ready={cecReady ? "true" : "false"}
          >
            {`HDMI-CEC：${cecReady ? "已就绪" : "未连接适配器"}`}
          </span>
          <span
            className="tv-plugin-status"
            data-ready={voiceRuntime?.backend_asr_available ? "true" : "false"}
          >
            {`语音识别：${voiceRuntime?.backend_asr_available ? voiceRuntime.asr_backend : "浏览器在线识别"}`}
          </span>
          <span
            className="tv-plugin-status"
            data-ready={voiceRuntime?.backend_tts_available ? "true" : "false"}
          >
            {`语音播报：${voiceRuntime?.backend_tts_available ? voiceRuntime.tts_backend : "系统离线合成"}`}
          </span>
        </div>
        <div className="tv-settings-list">
          <button
            type="button"
            data-tv-focus
            aria-pressed={Boolean(preferences.preferNativePlayer)}
            onClick={() =>
              void action.run(async () => {
                const next = {
                  ...preferences,
                  preferNativePlayer: !preferences.preferNativePlayer,
                };
                onSavePreferences(next);
              }, "解码偏好已更新")
            }
          >
            优先使用原生 MPV 硬件解码：
            {preferences.preferNativePlayer ? "开" : "关"}
          </button>
        </div>
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Volume2 size={16} aria-hidden="true" /> 音频输出设备 (PipeWire)
        </h4>
        {sinks.length > 0 ? (
          <div className="tv-actions" aria-label="音频输出设备">
            {sinks.map((sink) => (
              <button
                key={sink.id}
                type="button"
                data-tv-focus
                aria-pressed={sink.isDefault}
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const fn = window.echo?.systemControls?.setDefaultAudioSink;
                    if (!fn) throw new Error("不支持切换音频设备");
                    const res = await fn(sink.id);
                    if (!res.ok) throw new Error(res.error || "音频设备切换失败");
                    await audioSinksQuery.refetch();
                  }, `音频输出已切换至 ${sink.name}`)
                }
              >
                {sink.isDefault ? `${sink.name}（默认）` : sink.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="tv-muted">当前环境使用系统默认音频输出通道。</p>
        )}
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Tv size={16} aria-hidden="true" /> HDMI-CEC 电视硬件联动
        </h4>
        <div className="tv-actions" aria-label="HDMI-CEC 控制">
          {(
            [
              ["power_on", "电视开机"],
              ["standby", "电视待机"],
              ["active_source", "切至本机信号"],
            ] as const
          ).map(([cecAction, label]) => (
            <button
              key={cecAction}
              type="button"
              data-tv-focus
              disabled={action.busy || !controls.data?.cec?.available}
              onClick={() =>
                void action.run(async () => {
                  const fn = window.echo?.systemControls?.sendCecAction;
                  if (!fn) throw new Error("CEC 不可用");
                  const res = await fn(cecAction);
                  if (!res.ok) throw new Error(res.error || "CEC 执行失败");
                }, `已发送 ${label}`)
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {action.feedback}
      {confirm && (
        <TVConfirm
          title="确认设备变更"
          busy={action.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void action.run(async () => {
              await confirm.run();
              setConfirm(null);
            }, "设备设置已更新")
          }
        >
          {confirm.text}
        </TVConfirm>
      )}
    </section>
  );
}
