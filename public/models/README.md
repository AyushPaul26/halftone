# Bundled AI models

## u2netp.onnx

- What: U²-Net, small variant ("U2-NetP", 4.6 MB), salient object segmentation. Used by Select > Subject, the Object Selection tool and Layer > Remove background.
- Source: ONNX export published in the rembg project's releases (https://github.com/danielgatis/rembg/releases/tag/v0.0.0), converted from the original weights at https://github.com/xuebinqin/U-2-Net.
- License: Apache License 2.0 (U-2-Net). Paper: Qin et al., "U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection", Pattern Recognition 2020.
- SHA-256: 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8

## isnet/ (high detail, optional)

- What: ISNet (DIS, "Highly Accurate Dichotomous Image Segmentation"), general-use weights, 178 MB. Used when **AI quality → High detail** is picked.
- Not committed: `scripts/fetch-models.mjs` (run by `npm run build`) downloads it and splits it into 20 MiB `part-NN.onnx` files plus `manifest.json`; the worker joins them.
- Source: ONNX export in the rembg project's releases (https://github.com/danielgatis/rembg/releases/tag/v0.0.0, `isnet-general-use.onnx`), from the original weights at https://github.com/xuebinqin/DIS.
- License: Apache License 2.0 (DIS). Paper: Qin et al., "Highly Accurate Dichotomous Image Segmentation", ECCV 2022.
- SHA-256 (whole file): 60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a

Models are only fetched the first time an AI command runs, then kept by the service worker (or in Cache Storage, `halftone-models-v1`, when there is none).
