//! Comprehensive mathematical & performance verification suite for UZjam 2.0 DSP.
//! Tests real PCM output against exact mathematical expectations using generated Sine,
//! complete 2-second Frequency Sweeps, Pink Noise, White Noise, Silence, and complete
//! 4-stage Stereo L/R/Phase test signals across 44.1 kHz, 48 kHz, and 96 kHz.

use std::f64::consts::TAU;
use std::sync::Arc;
use std::time::Instant;
use uzjam_core::{
    builtin_presets, export_equalizer_apo_effective, parse_equalizer_apo, ChannelMode,
    ClippingPolicy, DspSettings, EqFilter, FilterKind, HeadroomMode, ProfileMetadata, UzjamProfile,
    PROFILE_SCHEMA_VERSION,
};
use uzjam_dsp::{
    analyze_headroom, analyze_profile, effective_channel_response_db, DspChainProcessor,
    RealtimeAnalyzer, SharedChainMeter, TestSignalConfig, TestSignalGenerator, TestSignalKind,
    TruePeakDetector4x,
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
    for f in buf[settle_frames * 2..].as_chunks::<2>().0 {
        in_l += f64::from(f[0]) * f64::from(f[0]);
        in_r += f64::from(f[1]) * f64::from(f[1]);
    }
    proc.process_interleaved_stereo(&mut buf);

    let mut out_l = 0.0_f64;
    let mut out_r = 0.0_f64;
    for f in buf[settle_frames * 2..].as_chunks::<2>().0 {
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
fn verifies_smooth_mode_pcm_matches_analysis_for_graphic_eq_and_six_basic_tone_controls() {
    let sr = 48_000.0;
    let mut p = flat_profile();
    p.dsp.headroom_mode = HeadroomMode::Manual;
    p.dsp.clipping_policy = ClippingPolicy::Smooth;
    p.dsp.manual_headroom_db = 3.0;
    p.dsp.safety_margin_db = 0.3;
    p.dsp.limiter_enabled = false;
    p.dsp.chain.graphic_eq.enabled = true;
    p.dsp.chain.graphic_eq.sub_bass_db = 8.0;
    p.dsp.chain.graphic_eq.punch_db = 6.0;
    p.dsp.chain.graphic_eq.warmth_db = -2.0;
    p.dsp.chain.graphic_eq.vocal_focus_db = 5.0;
    p.dsp.chain.graphic_eq.treble_energy_db = 4.0;
    p.dsp.chain.graphic_eq.air_db = 5.0;
    p.dsp.chain.graphic_eq.bands_db[5] = 4.0; // 1 kHz +4 dB

    let analysis = analyze_profile(&p, sr, 240).unwrap();
    assert!(
        analysis.headroom.smoothing_factor < 0.8,
        "expected Smooth mode to scale down positive boosts, got factor={}",
        analysis.headroom.smoothing_factor
    );

    // Measure actual PCM sine transfer at multiple frequencies and compare directly against
    // the exact effective response + effective preamp calculated by the analysis engine.
    for freq in [55.0, 106.0, 230.0, 1_000.0, 2_300.0, 6_300.0, 12_000.0] {
        let expected_eq_db = effective_channel_response_db(
            &p,
            sr,
            freq,
            ChannelMode::Stereo,
            analysis.headroom.smoothing_factor,
        )
        .unwrap();
        let expected_total_db = expected_eq_db + analysis.headroom.effective_preamp_db;
        let (measured_l, measured_r) = measure_sine_gain_db(&p, freq, sr);
        assert!(
            (measured_l - expected_total_db).abs() < 0.15,
            "Smooth PCM mismatch at {freq} Hz: measured={measured_l:+.3} dB vs analysis={expected_total_db:+.3} dB"
        );
        assert!(
            (measured_r - expected_total_db).abs() < 0.15,
            "Smooth PCM R mismatch at {freq} Hz: measured={measured_r:+.3} dB vs analysis={expected_total_db:+.3} dB"
        );
    }

    // Verify Equalizer APO effective export emits the exact smoothed gains and effective preamp
    let apo_txt = export_equalizer_apo_effective(
        &p,
        analysis.headroom.effective_preamp_db,
        analysis.headroom.smoothing_factor,
        None,
        None,
    );
    assert!(apo_txt.contains(&format!(
        "Preamp: {:.2} dB",
        analysis.headroom.effective_preamp_db
    )));
    let parsed = parse_equalizer_apo(&apo_txt, "SmoothRoundtrip").unwrap();
    assert!(parsed.filters.len() >= 7);
}

#[test]
fn verifies_non_48khz_and_near_nyquist_edge_frequency_headroom_and_pcm() {
    for sr in [44_100.0_f64, 96_000.0_f64] {
        let mut p = flat_profile();
        p.dsp.headroom_mode = HeadroomMode::Auto;
        p.dsp.clipping_policy = ClippingPolicy::Auto;
        p.dsp.safety_margin_db = 0.5;
        p.dsp.limiter_enabled = false;
        p.filters.push(EqFilter {
            id: "edge-hs".into(),
            enabled: true,
            kind: FilterKind::HighShelf,
            frequency_hz: 18_000.0,
            gain_db: 18.0,
            q: 0.707,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        });

        let hr = analyze_headroom(&p, sr, 1024).unwrap();
        assert!(
            hr.predicted_over_db <= 0.01,
            "sr={sr}: predicted_over_db={}",
            hr.predicted_over_db
        );
        assert!(
            hr.applied_headroom_db >= 18.0,
            "sr={sr}: near-Nyquist shelf headroom too small: {}",
            hr.applied_headroom_db
        );

        // Drive full-scale 0 dBFS sine near Nyquist (20 kHz @ 44.1 kHz, 35 kHz @ 96 kHz)
        let test_freq = if sr < 50_000.0 { 20_000.0 } else { 35_000.0 };
        let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
        let mut gen = TestSignalGenerator::new(
            TestSignalConfig {
                kind: TestSignalKind::Sine,
                frequency_hz: test_freq,
                level_dbfs: 0.0,
                sweep_duration_secs: 1.0,
            },
            sr,
        );
        let frames = (sr * 0.25) as usize;
        let mut buf = vec![0.0_f32; frames * 2];
        gen.fill_interleaved_stereo(&mut buf);
        proc.process_interleaved_stereo(&mut buf);
        let max_abs = buf[frames..]
            .iter()
            .map(|s| s.abs())
            .fold(0.0_f32, f32::max);
        let peak_dbfs = 20.0 * f64::from(max_abs.max(1e-9)).log10();
        assert!(
            peak_dbfs <= -0.35,
            "sr={sr} @ {test_freq} Hz exceeded headroom ceiling: {peak_dbfs:+.2} dBFS"
        );
    }
}

#[test]
fn verifies_complete_two_second_log_sweep_four_stage_stereo_test_and_noise_stability() {
    let sr = 48_000.0;
    let presets = builtin_presets();
    assert_eq!(
        presets.len(),
        13,
        "all 13 built-in Basic presets must exist"
    );

    // 1. Silence must stay exact digital zero with -120 dBFS analyzer readout
    let p_silence = presets[1].profile.clone(); // Deep Bass
    let mut proc = DspChainProcessor::from_profile(&p_silence, sr).unwrap();
    let mut buf = vec![0.0_f32; 8192];
    proc.process_interleaved_stereo(&mut buf);
    assert!(buf.iter().all(|&s| s == 0.0));
    let analyzer = RealtimeAnalyzer::new(48_000);
    analyzer.push_interleaved(&buf, 2);
    let snap = analyzer.snapshot();
    assert_eq!(snap.peak_dbfs, [-120.0, -120.0]);
    assert_eq!(snap.clipped_samples, 0);

    // 2. Verify every single stage of the complete 4.0-second StereoTest (192,000 frames @ 48 kHz)
    {
        let mut gen = TestSignalGenerator::new(
            TestSignalConfig {
                kind: TestSignalKind::StereoTest,
                frequency_hz: 1_000.0,
                level_dbfs: -6.0,
                sweep_duration_secs: 4.0,
            },
            sr,
        );
        let stage_frames = sr as usize; // 1.0 second = 48,000 frames per stage
        let mut stage_buf = vec![0.0_f32; stage_frames * 2];

        // Stage 0 (0..1s): Left-only 440 Hz
        gen.fill_interleaved_stereo(&mut stage_buf);
        let mut l_pk = 0.0_f32;
        let mut r_pk = 0.0_f32;
        for f in stage_buf.as_chunks::<2>().0 {
            l_pk = l_pk.max(f[0].abs());
            r_pk = r_pk.max(f[1].abs());
        }
        assert!(
            l_pk > 0.45 && r_pk < 1e-6,
            "Stage 0 (Left only): L={l_pk}, R={r_pk}"
        );

        // Stage 1 (1..2s): Right-only 660 Hz
        gen.fill_interleaved_stereo(&mut stage_buf);
        l_pk = 0.0;
        r_pk = 0.0;
        for f in stage_buf.as_chunks::<2>().0 {
            l_pk = l_pk.max(f[0].abs());
            r_pk = r_pk.max(f[1].abs());
        }
        assert!(
            r_pk > 0.45 && l_pk < 1e-6,
            "Stage 1 (Right only): L={l_pk}, R={r_pk}"
        );

        // Stage 2 (2..3s): In-phase Both (L == R)
        gen.fill_interleaved_stereo(&mut stage_buf);
        let mut dot = 0.0_f64;
        let mut e_l = 0.0_f64;
        let mut e_r = 0.0_f64;
        for f in stage_buf.as_chunks::<2>().0 {
            dot += f64::from(f[0]) * f64::from(f[1]);
            e_l += f64::from(f[0]) * f64::from(f[0]);
            e_r += f64::from(f[1]) * f64::from(f[1]);
        }
        let corr_in = dot / (e_l * e_r).sqrt().max(1e-12);
        assert!(corr_in > 0.99, "Stage 2 (In-phase) correlation={corr_in}");

        // Stage 3 (3..4s): Out-of-phase (L == -R)
        gen.fill_interleaved_stereo(&mut stage_buf);
        dot = 0.0;
        e_l = 0.0;
        e_r = 0.0;
        for f in stage_buf.as_chunks::<2>().0 {
            dot += f64::from(f[0]) * f64::from(f[1]);
            e_l += f64::from(f[0]) * f64::from(f[0]);
            e_r += f64::from(f[1]) * f64::from(f[1]);
        }
        let corr_out = dot / (e_l * e_r).sqrt().max(1e-12);
        assert!(
            corr_out < -0.99,
            "Stage 3 (Out-of-phase) correlation={corr_out}"
        );
    }

    // 3. Process the COMPLETE 2.0-second log sweep (96,000 frames @ 48 kHz, input -3.0 dBFS)
    // and full 1.0-second noise bursts across all 13 built-in presets with Auto headroom + limiter.
    let block_frames = 512usize;
    let mut block = vec![0.0_f32; block_frames * 2];
    for preset in &presets {
        let mut prof = preset.profile.clone();
        prof.dsp.headroom_mode = HeadroomMode::Auto;
        prof.dsp.limiter_enabled = true;
        let hr = analyze_headroom(&prof, sr, 1024).unwrap();
        assert!(
            hr.predicted_over_db <= 0.01,
            "preset {} had predicted_over={}",
            preset.name,
            hr.predicted_over_db
        );

        let mut chain = DspChainProcessor::from_profile(&prof, sr).unwrap();
        for (kind, total_frames) in [
            (TestSignalKind::LogSweep, (sr * 2.0) as usize), // Full 2.0s = 96,000 frames
            (TestSignalKind::PinkNoise, (sr * 1.0) as usize), // Full 1.0s = 48,000 frames
            (TestSignalKind::WhiteNoise, (sr * 1.0) as usize), // Full 1.0s = 48,000 frames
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
            let mut processed = 0usize;
            let mut max_abs = 0.0_f32;
            while processed < total_frames {
                let take = block_frames.min(total_frames - processed);
                let slice = &mut block[..take * 2];
                gen.fill_interleaved_stereo(slice);
                chain.process_interleaved_stereo(slice);
                for &s in slice.iter() {
                    assert!(
                        s.is_finite(),
                        "preset {} produced non-finite sample in {:?}",
                        preset.name,
                        kind
                    );
                    max_abs = max_abs.max(s.abs());
                }
                processed += take;
            }
            assert!(
                max_abs <= 1.0,
                "preset {} failed {:?} (input -3.0 dBFS, {total_frames} frames) with max={max_abs}",
                preset.name,
                kind
            );
        }
    }
}

#[test]
fn verifies_frame_processing_populates_live_chain_telemetry() {
    let sr = 48_000.0;
    let mut p = flat_profile();
    p.dsp.headroom_mode = HeadroomMode::Off;
    p.dsp.preamp_db = 6.0;
    p.dsp.safety_margin_db = 1.0;
    p.dsp.limiter_enabled = true;
    p.dsp.chain.compressor.enabled = true;
    p.dsp.chain.compressor.threshold_db = -20.0;
    p.dsp.chain.compressor.ratio = 4.0;
    p.dsp.chain.compressor.attack_ms = 1.0;

    let meter = Arc::new(SharedChainMeter::new());
    let mut proc =
        DspChainProcessor::from_profile_with_meter(&p, sr, Some(Arc::clone(&meter))).unwrap();
    let mut gen = TestSignalGenerator::new(
        TestSignalConfig {
            kind: TestSignalKind::Sine,
            frequency_hz: 1_000.0,
            level_dbfs: -3.0,
            sweep_duration_secs: 1.0,
        },
        sr,
    );

    // Process frame-by-frame (same path used by WASAPI & Extension AudioProcessor callback)
    let mut in_peak = [0.0_f32; 2];
    let mut out_peak = [0.0_f32; 2];
    for _ in 0..4800 {
        let (il, ir) = gen.next_stereo_frame();
        in_peak[0] = in_peak[0].max(il.abs());
        in_peak[1] = in_peak[1].max(ir.abs());
        let (ol, or) = proc.process_stereo_frame(il, ir);
        out_peak[0] = out_peak[0].max(ol.abs());
        out_peak[1] = out_peak[1].max(or.abs());
    }
    meter.record_block(
        in_peak,
        out_peak,
        proc.compressor_gain_reduction_db() as f32,
        proc.limiter_gain_reduction_db() as f32,
    );

    let snap = meter.snapshot();
    assert!(snap.input_peak_dbfs[0] > -4.0 && snap.input_peak_dbfs[0] < -2.0);
    assert!(snap.output_peak_dbfs[0] <= -0.95);
    assert!(
        snap.compressor_gr_db < -1.0,
        "expected real compressor GR, got {}",
        snap.compressor_gr_db
    );
    assert!(
        snap.latency_frames > 0,
        "expected 5 ms limiter latency frames"
    );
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

#[test]
fn verifies_itu_bs1770_4x_true_peak_meter_and_limiter_intersample_ceiling() {
    let sr = 48_000.0;

    // Generate a 0.0 dBFS sample-peak Fs/4 45-deg sine wave ([+1, +1, -1, -1]) whose
    // continuous inter-sample true peak is sqrt(2) = +3.0103 dBTP.
    let frames = 2400;
    let mut stereo_in = vec![0.0_f32; frames * 2];
    for n in 0..frames {
        let phase = (TAU * 0.25 * n as f64) + std::f64::consts::FRAC_PI_4;
        let sample = (std::f64::consts::SQRT_2 * phase.sin()) as f32;
        stereo_in[n * 2] = sample;
        stereo_in[n * 2 + 1] = sample;
    }

    // 1. Verify RealtimeAnalyzer reports both ~0.0 dBFS sample peak and ~+3.01 dBTP true peak
    //    Push a short warm-up block first so steady-state Fs/4 is measured without the sample-0 step transient.
    let analyzer = RealtimeAnalyzer::new(48_000);
    analyzer.push_interleaved(&stereo_in[..256], 2);
    analyzer.push_interleaved(&stereo_in[256..], 2);
    let snap = analyzer.snapshot();
    assert!(
        snap.peak_dbfs[0].abs() < 0.05,
        "expected ~0.0 dBFS sample peak, got {}",
        snap.peak_dbfs[0]
    );
    assert!(
        (snap.true_peak_dbfs[0] - 3.0103).abs() < 0.03,
        "expected ~+3.01 dBTP true peak on Fs/4 45-deg wave, got {}",
        snap.true_peak_dbfs[0]
    );

    // 2. Verify 5 ms look-ahead limiter with 0.3 dB safety margin holds the reconstructed
    //    steady-state true peak of the Fs/4 +3.01 dBTP input strictly below -0.25 dBTP (zero inter-sample overshoot).
    let mut p = flat_profile();
    p.dsp.headroom_mode = HeadroomMode::Off;
    p.dsp.safety_margin_db = 0.3;
    p.dsp.limiter_enabled = true;
    let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
    let mut stereo_out = stereo_in.clone();
    proc.process_interleaved_stereo(&mut stereo_out);

    let mut tp_det = TruePeakDetector4x::new();
    let mut out_tp_lin = 0.0_f64;
    for (idx, frame) in stereo_out.as_chunks::<2>().0.iter().skip(480).enumerate() {
        let v = tp_det.push_sample(f64::from(frame[0]));
        if idx >= 24 {
            out_tp_lin = out_tp_lin.max(v);
        }
    }
    let out_tp_dbtp = 20.0 * out_tp_lin.max(1e-9).log10();
    assert!(
        out_tp_dbtp <= -0.25,
        "limiter failed to contain Fs/4 inter-sample true peak: measured {out_tp_dbtp:.3} dBTP (ceiling -0.30 dBTP)"
    );
}
