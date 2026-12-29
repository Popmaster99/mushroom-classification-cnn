# Spore · Mushroom image classification

[Live demo](https://mushroomclassifier-seven.vercel.app) · [Inference API](web/api/predict.py) · [PyTorch example](examples/fusion.py) · [Evaluation data](docs/evaluation.csv)

Spore ranks possible matches among **37 mushroom species** from a photo or live camera frame. Select **All models** in the demo to compare seven classifiers on the same image. The gallery uses cached predictions from training images. Upload a new photo to run inference on the server.

The best evaluation model combined four visual encoders. It identified **1,690 of 1,741** held-out images correctly, 30 more than the strongest individual encoder. Its macro F1 was **95.73%**, giving each species equal weight.

![Spore showing a fly agaric example, two alternative predictions and the photo controls](docs/identification.png)

[View the mobile species guide](docs/guide.png)

## What did feature fusion add?

The hybrid improved top-1 accuracy by **1.72 percentage points** over SigLIP 2 ViT-B/16. Its first choice was wrong on 51 test images. For 49 of those, the correct label still appeared in the top three.

| Classifier | Validation accuracy | Test accuracy | Test macro F1 | Test top 3 |
| --- | ---: | ---: | ---: | ---: |
| CNN Fusion + SigLIP 2 | 96.34% | 97.07% | 95.73% | 99.89% |
| SigLIP 2 ViT-B/16 | 95.82% | 95.35% | 94.59% | 99.71% |
| SigLIP 2 Balanced | 95.82% | 95.18% | 94.17% | 99.71% |
| DINOv3 ConvNeXt-Tiny | 95.00% | 94.72% | 93.49% | 99.08% |
| Custom CNN Fusion | 94.83% | 94.49% | 92.88% | 99.37% |
| DINOv3 ViT-S/16 | 91.98% | 92.19% | 90.40% | 98.68% |
| EfficientNet-B0 | 90.24% | 90.87% | 87.40% | 97.93% |

All seven runs used the same split. These are saved **evaluation checkpoint** results. The deployed classifiers were subsequently refit using all splits, then exported to ONNX. Live accuracy on new field photos has not been measured here.

## Data and evaluation

The dataset contains 16,426 images across 8,724 groups. Preparation excluded 10 duplicates, two near duplicates and two conflicting labels. No recorded group or exact image hash crosses a split.

| Split | Images | Species | Purpose |
| --- | ---: | ---: | --- |
| Train | 12,964 | 37 | Fit model parameters |
| Validation | 1,721 | 37 | Select checkpoints |
| Test | 1,741 | 37 | Compare classifiers |

The custom CNN used random flips, rotation, translation, zoom and color adjustments during training. The fusion head learned from cached encoder outputs using AdamW, class-weighted cross-entropy and label smoothing. Caching made it possible to train multiple heads without repeating every encoder pass.

## Hybrid architecture

```mermaid
flowchart TD
    A[Photo or camera frame] --> B[224 x 224 RGB]
    B --> S[SigLIP 2]
    S --> G{Mushroom filter}
    G -->|Reject| R[Request a clearer photo]
    G -->|Pass| C[Custom CNN at 96 x 96]
    G -->|Pass| E[EfficientNet-B0]
    G -->|Pass| D[DINOv3 ConvNeXt-Tiny]
    S -->|768 features| F[Normalize and concatenate]
    C -->|512| F
    E -->|1280| F
    D -->|768| F
    F --> H[3328 inputs to 37 logits]
    H --> T[Softmax and top three matches]
```

The [runnable fusion example](examples/fusion.py) demonstrates branch normalization, concatenation, dropout and a weighted training loop. It uses small synthetic vectors so it runs on CPU without a dataset. The production head also centers, scales and weights each branch. The example does not reproduce the benchmark.

## Serving seven classifiers on Vercel

- **Shared computation.** Three ONNX graphs serve seven classifiers. The vision graph runs the mushroom filter and both SigLIP heads. The fusion graph reuses SigLIP features and produces four more rankings. A separate DINOv3 ViT graph runs only when requested.
- **Cold starts.** The [Python handler](web/api/predict.py) downloads missing graphs concurrently, verifies them against the [pinned manifest](web/models.json) and loads CPU sessions sequentially to limit peak memory. Large matrices use FP16 storage with FP32 computation.
- **Camera latency.** The [browser client](web/static/app.js) sends one frame at a time and waits for the response before capturing another. Hiding the tab stops capture.

## Run locally

Use Python 3.12. The optional browser tests also require Node.js and Chrome.

```sh
git clone https://github.com/Popmaster99/mushroom-classification-cnn.git
cd mushroom-classification-cnn
python -m venv .venv
```

Activate the environment with `./.venv/Scripts/Activate.ps1` in PowerShell or `source .venv/bin/activate` on macOS or Linux.

```sh
python -m pip install -r web/requirements.txt
python serve.py
```

Open [localhost:17861](http://127.0.0.1:17861). The first upload downloads the selected graphs from Hugging Face. For Vercel, set the project root to `web/`.

### Check the browser workflow

Stop the local server first. The [smoke test](deploy/smoke.cjs) starts with a temporary loopback server and checks four viewport widths, guide search, gallery caching, uploads, model switching and camera shutdown using a simulated video stream.

```sh
npm install --no-save --no-package-lock playwright-core
python smoke_hosted.py
```

### Try the training example

```sh
python -m pip install torch
python examples/fusion.py
```

## Limitations

Spore can only rank the 37 known labels. An unfamiliar species may receive a high score, and the mushroom filter can make mistakes. **Never use a photo match to decide whether a mushroom is safe to eat.** Uploaded photos and live camera frames are sent to the prediction server.

## Dataset credits

- The initial dataset came from [Mushroom Species by thehir0 on Kaggle](https://www.kaggle.com/datasets/thehir0/mushroom-species).
- [iNaturalist](https://www.inaturalist.org/) contributors provided additional mushroom photos from India and background images for the mushroom detection filter.

## Model credits

Spore combines a custom CNN with [EfficientNet-B0](https://pytorch.org/vision/stable/models/generated/torchvision.models.efficientnet_b0.html) by Tan and Le, [DINOv3](https://github.com/facebookresearch/dinov3) by Meta, and [SigLIP 2](https://huggingface.co/timm/vit_base_patch16_siglip_224.v2_webli) by Google. The [trained models](https://huggingface.co/zapops/mushroom) are available on Hugging Face.
