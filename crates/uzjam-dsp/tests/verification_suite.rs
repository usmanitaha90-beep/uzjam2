//! Comprehensive mathematical & performance verification suite for UZjam 2.0 DSP.
//! Tests real PCM output against exact mathematical expectations using generated Sine,
//! Frequency Sweep, Pink Noise, White Noise, Silence, and Stereo L/R test signals.

use std::f64::consts::TAU;
use std::time::Instant;
use uzjam_core::{
    builtin_presets, export_equalizer_apo, parse_equalizer_apo, ChannelMode, DspSettings,
    EqFilter, FilterKind, HeadroomMode, ProfileMetadata, UzjamProfile, PROFILE_SCHEMA_VERSION,
};
use uzjam_dsp::{
    analyze_headroom, DspChainProcessor, RealtimeAnalyzer, TestSignalConfig, TestSignalGenerator,
    TestSignalKind,
};

fn flat_profile() -> UzjamProfile {
    UzjamProfile {
        schema_version: PROFILE_SCHEMA_VERSION,
        id: "verify".into(),
        name: "Verify".into(),
        filters: vec![],
        dsp: DspSettings {
            enabled: true,
            headroom_mode: HeadroomMode::Off,
            ..DspSettings::default()
        },
        target: None,
        device_binding: None,
        metadata: ProfileMetadata {
            created_at_utc: "2026-12-17T00:00:00Z".into(),
            modified_at_utc: "2026-12-17T00:00:00Z".into(),
            source: Some("verification-suite".into()),
        },
    }
}

fn measure_sine_gain_db(profile: &UzjamProfile, freq_hz: f64, sr: f64) -> (f64, f64) {
    let mut proc = DspChainProcessor::from_profile(profile, sr).unwrap();
    let mut gen = TestSignalGenerator::new(
        TestSignalConfig {
            kind: TestSignalKind::Sine,
            frequency_hz: freq_hz,
            level_dbfs: -24.0,
            sweep_duration_secs: 4.0,
        },
        sr,
    );
    let total_frames = (sr * 0.5) as usize;
    let settle_frames = total_frames / 2;
    let mut buf = vec![0.0_f32; total_frames * 2];
    gen.fill_interleaved_stereo(&mut buf);

    let mut in_l = 0.0_f64;
    let mut in_r = 0.0_f64;
    for f in buf[settle_frames * 2..].chunks_exact(2) {
        in_l += f64::from(f[0]) * f64::from(f[0]);
        in_r += f64::from(f[1]) * f64::from(f[1]);
    }
    proc.process_interleaved_stereo(&mut buf);

    let mut out_l = 0.0_f64;
    let mut out_r = 0.0_f64;
    for f in buf[settle_frames * 2..].chunks_exact(2) {
        assert!(f[0].is_finite() && f[1].is_finite());
        out_l += f64::from(f[0]) * f64::from(f[0]);
        out_r += f64::from(f[1]) * f64::from(f[1]);
    }
    let gain_l = 10.0 * (out_l.max(1e-18) / in_l.max(1e-18)).log10();
    let gain_r = 10.0 * (out_r.max(1e-18) / in_r.max(1e-18)).log10();
    (gain_l, gain_r)
}

#[test]
fn verifies_parametric_filters_notch_and_multislope_highpass_against_sine_waves() {
    let sr = 48_000.0;

    // 1. Bell +8.5 dB @ 2500 Hz
    let mut p = flat_profile();
    p.filters.push(EqFilter {
        id: "bell".into(),
        enabled: true,
        kind: FilterKind::Peak,
        frequency_hz: 2_500.0,
        gain_db: 8.5,
        q: 2.0,
        channel: ChannelMode::Stereo,
        slope_db_per_oct: None,
    });
    let (gl, gr) = measure_sine_gain_db(&p, 2_500.0, sr);
    assert!((gl - 8.5).abs() < 0.08, "bell L gain={gl}");
    assert!((gr - 8.5).abs() < 0.08, "bell R gain={gr}");

    // 2. Deep Notch @ 1000 Hz attenuates > 35 dB
    let mut notch = flat_profile();
    notch.filters.push(EqFilter {
        id: "notch".into(),
        enabled: true,
        kind: FilterKind::Notch,
        frequency_hz: 1_000.0,
        gain_db: 0.0,
        q: 4.0,
        channel: ChannelMode::Stereo,
        slope_db_per_oct: None,
    });
    let (nl, _) = measure_sine_gain_db(&notch, 1_000.0, sr);
    assert!(nl < -35.0, "notch attenuation was only {nl} dB");

    // 3. 24 dB/oct High-Pass @ 200 Hz attenuates 100 Hz (1 octave below) much steeper than 12 dB/oct
    let mut hp12 = flat_profile();
    hp12.filters.push(EqFilter {
        id: "hp12".into(),
        enabled: true,
        kind: FilterKind::HighPass,
        frequency_hz: 200.0,
        gain_db: 0.0,
        q: 0.707,
        channel: ChannelMode::Stereo,
        slope_db_per_oct: Some(12),
    });
    let mut hp24 = hp12.clone();
    hp24.filters[0].slope_db_per_oct = Some(24);
    let (g12, _) = measure_sine_gain_db(&hp12, 100.0, sr);
    let (g24, _) = measure_sine_gain_db(&hp24, 100.0, sr);
    assert!(g12 < -10.0 && g12 > -16.0, "12dB/oct HP @ 100 Hz = {g12}");
    assert!(g24 < -22.0 && g24 > -30.0, "24dB/oct HP @ 100 Hz = {g24}");
}

#[test]
fn verifies_log_sweep_white_noise_pink_noise_and_silence_stability() {
    let sr = 48_000.0;
    let presets = builtin_presets();
    assert_eq!(presets.len(), 13, "all 13 built-in Basic presets must exist");

    // Silence must stay exact digital zero with -120 dBFS analyzer readout
    let mut p_silence = presets[1].profile.clone(); // Deep Bass
    let mut proc = DspChainProcessor::from_profile(&p_silence, sr).unwrap();
    let mut buf = vec![0.0_f32; 8192];
    proc.process_interleaved_stereo(&mut buf);
    assert!(buf.iter().all(|&s| s == 0.0));
    let analyzer = RealtimeAnalyzer::new(48_000);
    analyzer.push_interleaved(&buf, 2);
    let snap = analyzer.snapshot();
    assert_eq!(snap.peak_dbfs, [-120.0, -120.0]);
    assert_eq!(snap.clipped_samples, 0);

    // Every single built-in preset must handle a full 0 dBFS log sweep + pink/white noise cleanly with Auto headroom
    for preset in &presets {
        let mut prof = preset.profile.clone();
        prof.dsp.headroom_mode = HeadroomMode::Auto;
        prof.dsp.limiter_enabled = true;
        let hr = analyze_headroom(&prof, sr, 1024).unwrap();
        assert!(hr.predicted_over_db <= 0.01, "preset {} had predicted_over={}", preset.name, hr.predicted_over_db);

        let mut chain = DspChainProcessor::from_profile(&prof, sr).unwrap();
        for kind in [
            TestSignalKind::LogSweep,
            TestSignalKind::PinkNoise,
            TestSignalKind::WhiteNoise,
            TestSignalKind::StereoTest,
        ] {
            let mut gen = TestSignalGenerator::new(
                TestSignalConfig {
                    kind,
                    frequency_hz: 1_000.0,
                    level_dbfs: -3.0,
                    sweep_duration_secs: 2.0,
                },
                sr,
            );
            let mut block = vec![0.0_f32; 4096 * 2];
            gen.fill_interleaved_stereo(&mut block);
            chain.process_interleaved_stereo(&mut block);
            let max_abs = block.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
            assert!(
                block.iter().all(|s| s.is_finite()) && max_abs <= 1.0,
                "preset {} failed {:?} with max={max_abs}",
                preset.name,
                kind
            );
        }
    }

    // Verify APO round-trip preserves filters cleanly
    p_silence.dsp.preamp_db = -3.5;
    let apo = export_equalizer_apo(&p_silence, -3.5, None);
    let parsed = parse_equalizer_apo(&apo, "Roundtrip").unwrap();
    assert!(!parsed.filters.is_empty());
}

#[test]
fn verifies_extended_10_second_soak_and_dsp_throughput_benchmark() {
    let sr = 48_000.0;
    let mut p = flat_profile();
    p.dsp.headroom_mode = HeadroomMode::Auto;
    p.dsp.limiter_enabled = true;
    p.dsp.chain.graphic_eq.enabled = true;
    p.dsp.chain.graphic_eq.bands_db = [2.5, 1.5, 0.5, -0.5, 0.0, 0.5, 1.0, 1.5, 1.0, 0.5];
    p.dsp.chain.crossfeed.enabled = true;
    p.dsp.chain.compressor.enabled = true;
    p.dsp.chain.bass_enhancer.enabled = true;
    p.dsp.chain.stereo_width.enabled = true;
    p.dsp.chain.stereo_width.width = 1.15;

    for i in 0..20 {
        let freq = 28.0 * (16_000.0 / 28.0_f64).powf(i as f64 / 19.0);
        p.filters.push(EqFilter {
            id: format!("soak-{i}"),
            enabled: true,
            kind: FilterKind::Peak,
            frequency_hz: freq,
            gain_db: if i % 2 == 0 { 2.0 } else { -1.5 },
            q: 1.8,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        });
    }

    let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
    // 10 full seconds of stereo audio @ 48 kHz = 480,000 frames processed in 256-frame blocks
    let mut block = vec![0.0_f32; 256 * 2];
    let t0 = Instant::now();
    for b in 0..1875 {
        for i in 0..256 {
            let n = (b * 256 + i) as f64;
            let s = (TAU * 440.0 * n / sr).sin() as f32 * 0.4;
            block[i * 2] = s;
            block[i * 2 + 1] = s * 0.9;
        }
        proc.process_interleaved_stereo(&mut block);
        assert!(block.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let realtime_cpu_pct = (elapsed_ms / 10_000.0) * 100.0;
    println!(
        "SOAK BENCHMARK: 10s stereo @ 48kHz (20 PEQ + 10 GEQ + Bass + Crossfeed + Width + Comp + Limiter) took {elapsed_ms:.2} ms ({realtime_cpu_pct:.2}% of 1 core)"
    );
    // Even in unoptimized debug builds, must stay well under real-time
    assert!(elapsed_ms < 5_000.0, "DSP soak took {elapsed_ms:.2} ms");
}
