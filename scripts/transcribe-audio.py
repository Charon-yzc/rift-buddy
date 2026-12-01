"""Transcribe a local audio file with faster-whisper and emit UTF-8 JSON."""

import argparse
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import site
import sys


def register_windows_cuda_dll_directories():
    handles = []
    if os.name != 'nt' or not hasattr(os, 'add_dll_directory'):
        return handles

    subdirectories = ('nvidia/cublas/bin', 'nvidia/cudnn/bin', 'nvidia/cuda_runtime/bin', 'torch/lib')
    site_packages = dict.fromkeys([*site.getsitepackages(), site.getusersitepackages()])
    directories = []
    for base in site_packages:
        for subdirectory in subdirectories:
            directory = Path(base, subdirectory)
            if directory.is_dir():
                handles.append(os.add_dll_directory(str(directory)))
                directories.append(str(directory))

    if directories:
        # Native CUDA loaders also search PATH when they call LoadLibrary by name.
        current_path = os.environ.get('PATH')
        if current_path:
            directories.insert(0, current_path)
        os.environ['PATH'] = os.pathsep.join(directories)
    return handles


def error_detail(error):
    lines = str(error).strip().splitlines()
    return (lines[0] if lines else type(error).__name__)[:400]


def is_cuda_runtime_error(error):
    if getattr(error, 'winerror', None) in (126, 127):  # Missing module or procedure.
        return True
    message = str(error).lower()
    if any(name in message for name in ('cuda', 'cublas', 'cudnn')):
        return True
    return ('library' in message or 'dll' in message) and any(
        failure in message for failure in (
            'not found', 'cannot be loaded', 'cannot load', 'could not find',
            'could not load', 'failed to load', 'load failed', 'unable to load',
        )
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--audio', required=True, type=Path)
    parser.add_argument('--model', default='small',
                        choices=('tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo'))
    parser.add_argument('--device', default='auto', choices=('auto', 'cuda', 'cpu'))
    parser.add_argument('--language', default='zh', help="Use 'auto' to detect the language")
    prompts = parser.add_mutually_exclusive_group()
    prompts.add_argument('--prompt')
    prompts.add_argument('--prompt-file', type=Path)
    parser.add_argument('--no-vad', action='store_true')
    args = parser.parse_args()

    sys.stdout.reconfigure(encoding='utf-8')
    try:
        if not args.audio.is_file():
            raise FileNotFoundError(f'audio file not found: {args.audio}')
        prompt = args.prompt
        if args.prompt_file is not None:
            prompt = args.prompt_file.read_text(encoding='utf-8-sig').strip()

        # Keep stdout reserved for the JSON response, including during lazy decoding.
        with redirect_stdout(sys.stderr):
            # Retain the handles until model loading and decoding finish.
            _dll_directory_handles = register_windows_cuda_dll_directories()
            import ctranslate2
            from faster_whisper import WhisperModel

            def transcribe(device, compute_type):
                model = WhisperModel(args.model, device=device, compute_type=compute_type)
                decoded, info = model.transcribe(
                    str(args.audio),
                    language=None if args.language == 'auto' else args.language,
                    initial_prompt=prompt,
                    vad_filter=not args.no_vad,
                    vad_parameters=None if args.no_vad else {'min_silence_duration_ms': 400},
                )
                segments = [
                    {'start': segment.start, 'end': segment.end, 'text': segment.text.strip()}
                    for segment in decoded
                ]
                return segments, info

            device = args.device
            if device == 'auto':
                device = 'cuda' if ctranslate2.get_cuda_device_count() > 0 else 'cpu'
            compute_type = 'float16' if device == 'cuda' else 'int8'
            while True:
                try:
                    segments, info = transcribe(device, compute_type)
                    break
                except (RuntimeError, OSError) as error:
                    if args.device != 'auto' or device != 'cuda' or not is_cuda_runtime_error(error):
                        raise
                    print(f'Falling back from CUDA to CPU int8: {error_detail(error)}', file=sys.stderr)
                    device, compute_type = 'cpu', 'int8'

        print(json.dumps({
            'schema': 1,
            'engine': 'faster-whisper',
            'model': args.model,
            'device': device,
            'computeType': compute_type,
            'language': info.language,
            'durationSec': info.duration,
            'segments': segments,
            'text': ' '.join(segment['text'] for segment in segments if segment['text']),
        }, ensure_ascii=False, allow_nan=False))
    except Exception as error:
        print(f'Transcription failed: {error_detail(error)}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
