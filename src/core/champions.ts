// Written by `npm run champions` and `npm run universal`: run them again rather than change this file.

/** The trackId of the driver trained on every circuit but one, rather than on a single circuit. */
export const UNIVERSAL_ID = 'universal';

export interface ChampionEntry {
  /** A real circuit's id, or UNIVERSAL_ID. */
  trackId: string;
  /** encodeGenome of its weights. */
  genome: string;
  /** Its checked lap on its circuit, s (evaluateCircuit); null for the universal driver. */
  lapTime: number | null;
  brainVersion: string;
  /** The generation it raced in: `seed` and this many generations of 'es' with 60 cars train it again. */
  generations: number;
  seed: number;
  /** The universal driver only: the circuit left out of its training. */
  holdout?: string;
}

export const CHAMPIONS: ChampionEntry[] = [
  {
    "trackId": "interlagos",
    "genome": "KDVGP1yU7j8MkaY+TH3hv3tgDsCOkQ3AxNbYP3x3Gr9ZL+6/OrU6vgvVuT+sT0Q/9LgfP7BLfD4w/E4+9+PpPulyXL54ByLAU0zsvUS0Fb6VuUy/+C9uv3SmIz67s0K+TEyEP403hr681lY/d0ANP94Kfr/zJI8/ULJROkYLtj8lGL4/4q5UP1Cey7+7xwe/GEEavyGihr/1c6E/I6a4voVmjL+Kdkq/uCSqvxGtsj8rZPI/pU+kvsPYrb/I1Pw+spupvwnnrT4yWyK/6X+jv+UBZj1EY7M/SKh3v22jQD+pG2A+Oy/zv5+JjT5bJmQ/3pYwP3YUrr87Csy+ozM7Pwh/o79YDb2/WFkNPtAxs78n5dI+YxacPqHfKr5Ii+y+BLHEPje8Nb7Fj4m+EBWzPUc0Sr0LjhM/9aBKPt/gFj8Q8qo+EFp5PJ8uPj5GUb6+iLGwvh9B7z4mfHu/ArUJPocTiT0Lz8I+C/UHPzYBwLurt/w9x3jAvb3Gtz/2E+8+SmqYP1WobD9Qzj2/PV9rvzxJSz48UWu/fECzP0yF3r6emqq/6rO9v6LpLz9ErljASESaPoseEsCNZ/e+kJ0PPhqjrz/bwEg/DILTvYjvQj6T+MC/dkhHPyT0pz/aVoS/l2aXvmaNjr/5kIq/SrIWPwi7Lz3+tia/Z50aP83/d78BJ6a+aClHP5HkGz7bipk/7Qoov8gdGz4zWA6+EiCRP3UuhT94X4I/zRJIPjw6ur6vqxi//yttvkITnb8qD46/8DYtP1emG788moC/fadmPyf0B0ATMX8/mf0hQIL2ib9nhN8+4ewNP49e6741DB8/9Xi5v7ehqb4Hm8k8VzacP6CQs753zbU/pbE7wOCg4b/bPYE/iXu9Pi4A0T/zay29LIRKPM8a+78oFIY/grQCP0bdnT/IC9C//lR4vv2q8L5cHSM/B8IPQG3rTr+7qPW/2UnPvyHkl74F/ze+Y4gTP4j9Lz+wkOq84x+gPl6Aeb6zR5E/cTgZPq1WFT+IcbW+L9krv/Jbrj9TvCs/boF7P1R12z6pIdO+rmBrv7bYBz6Lr22+7J0KPruRjr14YVJA61pLQGwDIEBRZzu/OIoLwMhXpz+7SKA+L7lzP2dF2r8xSwg/kng9Pq01uD5airs9csmbv29nMT+HTKI/Fu2Mvl1jlD6BW4C+OkuVv7VOB7613do9x/r8v5k7JD7NQdu/36mXvuicML8TMgy9rKROP6bkvT+LamE/fD+QPq+dLMAwz3g/X8QTP8A3PD0rAB8+7XWYP32Nhr8yIxI/jf4Lvru1W79nbQq88tksv9jHmb74jGO/g2FwP374PbwrczA/+3y/vq+Iyj58apo9v2rHvgt4iL/UnKK/bobAv6uj1T4ve5W/y3R4vcwbgz1HOOo+oO9Dv23oXT+yXJC/TUQpP61xoD5VJ7I/KutCwEDDYD/32go/D8OYvmu7ab8e+U48cJCFvgZrA0DWW3E/aLYJQLsVB791/yo+ECiJvzbot78Opcy+B5b6P8OG779l7Hu/0g01P4sqd75t9Ag+7o3aP5k12778k4A+VttoPgS/oj0q5oU/LYq1voQKeL9J7VY/r1tzv0vx0r+t9oi/ffF5v3/jCj7tbOu+f2IBQBH99j7/1eA+HjmPv9KLCb97BGI/zwONv+wmzT98LQG/Sbe8vif/gj5VmpE+xk+Pv4anCsDsxYo9BWYKQCcTCL7XyYy/Mgiev+ZRMD2C5rA76bh8P0g9WL/BWFM/ejKbPlkHzL80FAdA81BPv6siir+mHI0/Z8qNP6abub4=",
    "lapTime": 80.80000000002707,
    "brainVersion": "2",
    "generations": 390,
    "seed": 3
  },
  {
    "trackId": "monza",
    "genome": "2wNCPlw1fr37xzA/l0CcP+lkob9KJiM/06EkP+QqML8qR7Q/K66+vR7GiD9av42/limHPzZJub4U57k/ddU2Pyxh7T2kY4E/7UaYPr13HL9v5wE/RgbzP0pohL46e9e/Jtw0P+w5r7/xQg5A4wIeQByY8T5KNCW/JMVavfKdL79i8Yi+L/Uav6zAiL2Tqu8/1JLpvL/WFL9Z6cI+OOznvrJZ1z5VsSM/pw3bPYV+SD/5ZUC/fpL5P8Z2gz9PRoM/K1xKQH7sm77oVgG/ZdFUPqjnHTwvnGc9whnVv6S5xb+QgJI/W69RP/riVj+SMeO+B05wv8+IvT6V9Zy+JV5uv5tmCb+D/Iq/clzevvsXPj7KhP89NigYvcy0dT9stkS/U5vuvw/DDz+Ba/K+LcQIvzgJEsA46Vo/y2xJPyksgz9Uxh+/ZODWvtwrIj89aOE+5c7FvoTiSr90324+4UKUP2Shej/n750/mcabPxPtAUB8Wva+bb4WP4/TK0D0iuY/zqcBP0E9kz/+Gqi/dgPPPkhA6z60BQa/OLRGvwuxv7+BRZC/dBEbv6fRB77pFK2+KsICvmwPrT8WCnI/8J1APp2VBT9ueJ0+t7Oov3CEXD8scCC/MjUFv2Fx+D6s0oG/FrS4vJpn4L44V32+efRrvSUywr9rLGI/NqscQIIueT5gVrQ/A0rvP4Jt7j9v2Tm/YyiDvw1NgD4IrzK/I4Wov9rgTb+oaPA+EzdVvgQxiL8Nqxi/5u69P4+12z5/Hyw+N387vzC1FD8ndos+Xr6ZPkLDkD6l2uO/QQmXvrfpqr/hMHG/DUE/P+Fzdzs5NLa+eByUv7qM5byt5ge+RX/kPvV8gryCFIE/ip/VPQ7BnD/aDmi/AlzlPmxVLD/fHGy+wM6IPR4Imr4WkGC/ZRkEv+EoAUDHwMO/4lO6vysAsz0Nd/S+blRSv1tLq788AYjAp8Ldv/aTZL7otdM+Vm/iPETbwj4obEG9bleKP+TQbD8v4iS/vr+EPUwdNT9jrLq+U3NSPm4KFr8vA5U+oB/LP7dHGD8Ka2683EnmPRQkDL+KZla+JvbhvuFCLsC8SQC+3wcnv9ttyT9zDwFAYBtjP6kmor92bfU9Cc3mv8b5lj7zGOA74p20vcBbMT8bfJc9Avolv52Twj/iBMC7sSslPksaMj+GlTK/n9DUP/5XFb/gqOi+2WFpP853lj7utHC9kOWWvjLF7L+IR02/2rn1PYMCDz7is5Y+3U6rvGqP5r72igY/3819P3b/vb9Xkb+/pwl1v3r9lbyhpgu9DMsZvzXh9j7oSMO/wYGlPfrS/r71Uls/JoHJPpfLEr9rYrS++HGEvygROb+S3gNAwKt5P3HUEkBmYO0+GLkxPv+Qfj75Boq9KzgZv7hnDz8fWay+SDAsvzX3uD/9gn8+DaOQPiP/ez29nwW9xvyDv6AImr+OHoE+/Chtv2cRGL91WLi/57v8vnGwhDyAtm+/t73bPnAlGUB8714+3HIvP08wOz9K3Ky+x3vBvqW3g74fGGA9AtTaPQkAobp8ZGm/l6yyvmKMUz6JMAHAAtXUP6K9Vz/DHGu+IjHZvi5xFD8fFJE+YxCAPwHVVT/0xe4+hdGOPwbhtj53qWi/zk5Bv/Y5jT71OUa93T6Av2r8VL+OgLA+sZdiPKoPh7/UVDc/9mUWv3iniT9DDvO++B2qv+mchj1sdZU/9HYHvsZ8fj8n0eA+xYY+PkeMgb8iOZe/yyxovkfNbL9QQwpA8OHQvgW5W8CE2cI+/R/mv/InVT+UGKI/7COZvoQNIr8=",
    "lapTime": 86.56666666670289,
    "brainVersion": "2",
    "generations": 386,
    "seed": 1
  },
  {
    "trackId": "spa",
    "genome": "7FhvP12aNb5Sjxg9e9+Ov83sA7/BbOe+sKaJPnQ1QD95Ipq+OsuFv7bMxj4hTO8+UMfkvmEP2r/iXC6+tvkdQAPXbr7rUzC/RFosPwNCOD4e9GU/4Q0Avgcfsb54gn69Kzn6Pc3gkL4S9Ym9HmHVv1d867+nHjvAiz2zvzyA8z9oB4++ObIXPqHvIcBvY26/zbuEP7cbVL5Svma9dZsLPoq6wL4G6xM+J+pTPpeajz0cLNI9KAVivwq2zj675BS+it68v7joFL8zU5s/FWETv/v4kb48KRq//EAqv1b+6b/cupM/Whsbv4MZQz8Q4zC/A7FvP4Es0b5UTeC+3KB8P4GrNL9swADAkC/NPuDfhj8MDLo9NkiAvhuMqb8m4YI/3aZEv0JZij5Jni++BYRfv/7R2b+OeUA/uGldP/QHLT6G9gvA1kiSP7HgDr/G3uC/mIEnvlAiCb+QKYO/J5lWPyScab+lX6u++tbKP5F3c790LUU+7DHyvahQob+HqH4+LjfgvpeAbD6hCVW/A6NRP2V/HD4dA4290Qs6P8yjAz2V09S+RV8Yv+3nPT6Eazq/HgZdv/2/ur5aZvY+3ZmuP5Vuzj0MUnE/LUlfPzBCxLywVyG+1Q84vklaOz7Amxc/Q/Wgvy1UQT0BLoa/ggo6P15IIb+wu86/xY7gvr9sxj6ym2K8noBeP0PZfb1UnvO9BDyTvtpzeT2HEAi/OzNuvzPYAT+nbaG/86JuvzeXH79q3OG+unpuvv/hAD+y6zC+fSOzvxgTsr/eBFe/QcrFPhMbbj/aPnS+wFAsQGcJvr/Y3rg+kVrIP/RhEkDOKqK+y1Yzv+BoFT9j/1O/+NKZPwNwhT659Ry/wl14v1Dng7+gEkO+B4UXP840kT/8zs4+7SQVQCRMHL8R0Jk/+CcMvgJ6Bj9iv+8+DvEZPxqH7j4OJglAiaoGPvE6zr+NbQ/A1/AUwFbNTr9BL0e/YRdBP2KqMz9x+wlA4YJAP3D7t76DgrA/VlPTu3H9pL8Jyss8tWWjvozPab/j7Wu+riyNPpg0KT+qB6E/gYe+v/+bpD3J4P4+tcXnv9F2cT8Pofs+0DsGQAJukD/YYA6+T7pfvxe7qD0EgrO/JU1zvq8fQb9HLW8/xFPavrUh5bxpKPa+uLgePykmZL8O/+i/kIFdvkVFp76us9O+tYRzP/1Ow79+3aG/csBkv+hkJsDV0rG/T449P7/Cjr9xAc8+6JuQPilJDUD0v7U/e3sSv7NqGsB8YmK+LQjLP9c1pL8QZUC+Dzynvp7wUr+gpKY/gNcPP2pOiT5BYz+/dcAfvz9fFj8UIyW/WZGSPFu0eD4Tq649Y/invvnRrDumMHE/1ahSv/u2lL99dcK/3cdFv++Wvz40VCo/V6Erv3FXjD5x3Ee/1/xEQJch9z7Pb1W+PF4pP9gtbL6aJEk/bciVv5jHsz8M9vo99oVzPR/AB8C3eKi9SQwpP3GeuD83PoU/dlQDvb6SFD4aEnM/OzC1v71YP74UAY6/1crTv/55s7/0FkW/ckO2PcceOr5nGYy/0CcJP4Vku79SzA+/DRyavj/2sj+YbrK+b6jOvxafYr9DlAa/WFUIPqRePbyANmG+iozcv9uTmj87xGu/12+jPzRBSz0bGsc/v5PAPpM+ab9Bz7Q/ulG3vlDdyj+ht9a+19oDP2XD8L6Ad1A/0ZyPv7TSZL91sHQ+DC7NPwRpDL836s8+gkiFv895lb5Gpre+MDnJPi7Vrr/EKiy+1MjOP4Yi5r/337c/NquOvshLAb8pmWE/ScrTP7uDv70=",
    "lapTime": 121.36666666675903,
    "brainVersion": "2",
    "generations": 399,
    "seed": 3
  },
  {
    "trackId": "silverstone",
    "genome": "kwYvv7CGMT6o6nK/o//Vvz75Tr8lII2/hPHYvFCQDkBVZKI/yCphPXwW/L9ybkE/rBmlPidYOj/hbpo+Z6OPv5YZkb83dC2/AKqvv3zGeT8PMdc+hGAVP6OE9z93guU/4xKHP7fcqb6y3oi/MeiFvoebIj/IuzG/kG2OvzlB2D42ovK+xvW2v96Xwr1mTLA/Jm2KP3XMSr+664I/H1NkPi2BVj4BGQI/HSHLP50sCkDBFGi8QZ0BwE2Kjz+U+ES++1Scv05KZ71FQIi+cbukP+KxtL2y/LW/ABONPfmWKL8pAb4/CE5lPhJAzz70fjW/IquGPjxpnj+05MK+N+Rlvm9PXb0VO6q+AZubPyC0Rr95r56+KWkDvx9pgj4f426+BaOCPxoEa77y3aK9Dnq/v+YRi7+j3oK/1Ci3vscJ3r+ZQ6y+0RuIPn7Rkz1YgyI/hA7svf2Pcr9ta7G+LChDvlzoPr/z9Xa/pB4/v0ikJL/tgz8/K3RFvSi7+D2ay2a+wyKDPxfXPz9cN8u/kKI6P5fH2b7MABG/oow6vvKSrj44rKY/HJyiPxJa8D//pgo/7wb7PtBZlb8N+aU7RRwFv7bNtb/IFP68Y72xvfUYm78XfxK+LTMZQFkb0D55oDW/4v+bv0ECbz+U6Ec93Go4PvnSAMAmlBW+Bf68v3jb+r7hvs2+2vDxv9IVRb+09DG/Jo5wPxH5Jb5xUja+bIqcv4xADT+cIsU+HSx4P6ACWb8isxS/U69ivyNpzT4f6II8K4RFv8BLh7/Rejo+K0qXPzvtV71OOy2/vskEv5Yhsr7Rxg+/sUbhvlzk5T5kqIE/V9mGPzUfOj9xVAc/cg5Ev70cRL4dkks9l1RyPyAIZr5W0Vc+8jZ0P23Ayr9XLC0/4Uucv0vzfb4ccJ4/2cZxP/9kBDwfbkm/W6IKPrfjnbyBVRy/KFgFv4JcRb9hr2O+OXc8P2a6k76LNj+/4HV+PuxMKr/1lui9zWxXPzn5T79twIE9+jupP+CCyb6idlW/flVJv87R8T4hDTs/GBQVv2Xb3b6nmGi+w76ivXg6rb42nAY/YkYVv3nFQj/jwE0/iaNWv71O2755gpG+J4cyPwxawb+iTmi+EEOFP6OK0758xbW9Fj6PP+Guhr798r4+ks7Ov6T4iL94ZVu+pMqdvtRw5T3fuCo/I5ESvjEWAT/5clo+cIenPoyZgb80AC8/lfzePtqGhz1SlXK/ya6gP6fH5D7YbU2+Y1INPVYAqr2roUC/wTHxvm1Sir4bhCY/BsaWvY6nGD96qTe+fzzYPqkw3b4rOs4+ZdNqP/9klr9jYOm992mUv6STd78AEhy+HSLYvxc5qD7Thww/GSlBv4ZN7z2HMXY+dqgQvlDfbb/dxui+TfvEP1Yl+D4+zd2+WqTpPQF2C7/FFIK9qXroPviBwT/oVxFAD/MPPn8U4b/Ds5a/VshjPirifj7n6Ri/1aUQP+9VJz9QerI/AlfRPoHrx78v6Vm+SNVrPHvhFT/7ej6/aFMsPr9BQ78FTGS+fU1XvdaprL0klg6/0VWuP0TNn72k8K+/k/wdPWairz6/YSo/NLrWPzVYor8mLTZApWzlvpZbAsBMH/u/2oXOv7LN7z5N/08/oTLcvj4+pb6wrYu/Z/UKPejwJr8F4c4+EOb5P4lTVr9c4CI+Lh2uP9YyWj+R1rg/DWEsQA1/0r6Ngls9enKNP4FN6z6gLq2/qhEevwq0F8Ci3FO+jqG5Px+P5j/Tub+/BGmMPw5lVL/W9SK/o8bZvql+wb2cGZo9BoDoPpUiPL8=",
    "lapTime": 103.85000000006477,
    "brainVersion": "2",
    "generations": 400,
    "seed": 2
  },
  {
    "trackId": "monaco",
    "genome": "hKFaPgIIh76CQB8/EIXpv/l9nj1qWn+/E+Z7v4ulBT+Essa+Eh/OvVywNL5gbns+9dcEvyALjb9oyHs/RXL+P8rUa74hv5e/ckRpvg8F1z7AC3i+d0Crvlk++j0t/jC/zTf/PlBt6LysUry/dk5Wv3muSL8r6ca/C7ozPzs/AkCDcJk+v66kvkE6ir/jUB3AYSwcP2Ma4D8+hdi+tBPtvoS9Jr9ta0s/C8Tyv6g9Sz6xfaq+YpDZPedzfL/BOJY/8ddFv+SDoD/rr2A+fXc9v5HPIj9uK5G/dzsbviDRur8cSP++HRErv0F0zz9u4kS/k6czP3dUoj6RYJW/SFIKQHYPa78Gvl+/HLNgvw19zD4c0ty+zqyOv1pDGb8uWrU+FeL2vZMaPr9tuT0/1B5ev4vLmL+UqkU/51TwvtZBVT+3mEe/t5DFvlE0U7+pgtC/FfOePrkKiD30bfO/fOfrPplayr1PnXC+ZW+fvi7BX7/6vsQ/P9jtvps5PT4v4UE+oTALP5Xp9b7FuyW/sTHkvlKqRL/YfM08QKzwP/QWWj+gpjK/w1SivyxI/70JZqm+JTg0v17LKL+lrd8/AB60P7gxNL5IU6g/ZCyhPrrI8L2W6qG+Z7fCvn4dWb7WLzM+YenlvpYUlL6tJCu/uRoOQE9Pk77l39q+PD1Evlwx874zMji/7I4iv7LPGL/0kpu+5T1mPzD9Gb8MEMK+hPTXvRNFqr1Tcsk+Ho8Jv9IOor5cXUS9q4dEwEGJnz7CLdi/xcD3PjlUFb+Hc/4+CDQwv+Py/z9CdUw/RNtGP7KzkL/txxw/Y6ILQODwbj5ffjk/KhGRv0d71D4nIDW9XXINP4eTP78sm/8+xpcTwKt6wr5uIvM+IX0wvq3t5T5rej+9771oPm37wb4l33a+bsyZPgdlCz+jG6a/T/Q3P/vJfL/4hXU/ScTnPr0Qcb/DMwi/zPOqvgNUTL9daow+71k5v0+SKj+p3OQ/jlydPuhpvr8XuJA+/Hs7v1VbgL+GfUw/1YawvqHhD7ydDFu+Se0GvWje7D4v0QBAyz/7vg9iLr9nuTI/1psRv8VZu74PpSC+OajJvm1kuz+G4mW+2BRSvXLPKb/9g6O+ByG7PsyN/z66pxe+T2HuPmlIFTzB1re/g8S5PzF4Fr+9DPe+p28yP8jkLr/ZHKW/Hc+Tv6GQ7z5UZXO9aMKav6Jezr+s8bW/Q4slPim6Gj2NBRu/k3qaP9ehlD+rHcK+rIpev4l7BcDS7Rq/U5uMP+WB8T3Y0hI94mIAP8wuzb+xuL8+UYnSvqdum70/GY2/2FxpP/RJl78fhcA+qMrkPlhQwr1gczK/FWNEPy2mbj4DchpAqWTJPdssIMA2oFG/FSksPl1eEz+moWO+SQ+4vzw8+Lsd+kK/iL9Kvn8UH77geaM/2RB/PtaMrj+8uY8/HStovh2L4D+utYo/q6r5vsf8R79YOFC/YZqbPz4UWD5lu9M+HEe/PrZP6T/daEO/dv+xv2jmtD/U6Fe/SZ2tP0YEir9tf28+zO9IPwm4XbuZv92+2CoEP8QyE8Amp6e9SuwlPt6XGL+A5Dy/FLDfv7jjLD8qbDO+HNe7vuk+mr/spww+yqxSvodxnr7yORrAoEdBP9eE172yN0k+wnsFP1PK3L87QKE/QYLfvUCZgz9bchk+iKkDvyrh0L+8bio/yjv2PpcSNb/icTw+Xu1mQAfMjr/dNic+KG9Mv8UKib/dwaQ9tolJP50PNL9Gcpk+ARR5PjWcIb9/h/+9xWAzP5ybSz9wIBhAqrQjPtE6Rj4=",
    "lapTime": 85.63333333336747,
    "brainVersion": "2",
    "generations": 395,
    "seed": 3
  },
  {
    "trackId": "spielberg",
    "genome": "cLXuvLrLqD9XKng/x3LMP0eaAz/vq3a/vOpgv9CJOb//Srq/IEujvsItgT/mhIq/I9qlvwB2H7+fnQS+FydLPzRegz9CFRbAfluIPUcicT+TviE/EGa+PvEuWL9CcyC/bwmlP4zivD8ER+q9uSUhPZQeTb7FVYc+RkAyv8FDjj9Ctsk+Bt6Tv/1b6L9AZne/rLLBv+oWpD2dh5c+KtZ2PifFhb+tbSw+osomP4lH3D1WCbU/JQcKv9CZmr+voGU/a3MHP0no8L/aqOQ/Y5Hcv/W5pT7yI6K/IHIfvhFTbr/qWha/TAnXPQy+zD2fpze/+IFPP3q/y77nIjY+0lKUP1k9DD/YeIi/kKKYP/REbb/Dxga9jqtYv6fGsb+/2d8+D9/HvyQSS78FgAZASHNhv0aIgL7AXpw/a28KPz8DyT+T3yK/ddP4PhWoOL/OouW+wOi9vnGW4b1ubhG/6qSlv2mahb5ARBA+UVwFv0HKlb4+0Dq9VH9UP09TNj4GSVo/Mhbrvfhr476H+0Q/YvYaP3gibT9z7BC+Ix9yPwBhyT0a5JO/Pq9bv2sZLT+l7pe/Dty9vn7AiL9wFY4/oLcrPw9CqD9OgYM/tj0WvtnZur6h8tK/WGIFPgZJUD8Q8q2/h7edPsqasr5RjYi/kfugP3Ugwb7zuEy934wIP2CFsr86CdY++VcUQK5mLj/Gc7Q/QcjGPvhWLj/HHE++GLzwPhnyob9V3Qi+W0MgvxFnP7xnXOq+V8a2vhnUW70H/ie/NJAQPqa9AD+eToI+ES4Avx1Aij8xLyQ/0NFMP61Fzj7+LOc/AEFAP22XtT3RMKw/oZC2vqc3oD9MGXs/uYhEPjmHk75FVUq+qDQQwFqm4b8wCgc9I6fKPZfGoj8bp3Y/O6+zP8LKr797FCC/N1CYPi/C0r5C1RXACovdvk79tz6y4e+9kf8RwMGY6r+Us0fAAPIpwNX9ur+gNqS/NNE8v/X+uD6Lq9s+zn79P3Iysr/vH7I/7/+PPhx/7b4h8TK/S/8jQE8BMr1h6jE/i6IyvjXHNj+ND2+9oWnBvz4WNT+GzBQ+psRJv/F+/75Eg5g+r2g6vfLxmr91oo8/axiUPgKsbT9/Uqm/QRdXvjZrRj/EzLA+QBoaviRgET/Qj9A9BIMRPhl/PT8Sqp4+OCtSPn22x74dbXe/2t6FP76Mkj08kRM+ic/XvlaaDsBmQNO/Y14NvyK7Vr/LvTw+3Mg6Pz6YmD85Gvc+qaa2v0ilkz5PpbS9G2JsPy54i7+ER/q9CoqUPflNC8AreWi/FEBNvMsJ6b0uPT4+yTEnQPrm0D59tzO+5X5bPi5UHb9i8hY/fAZcvjR8eb90d1o+pJAFvlWDMMAMILu/TRl/vyxcCT+jLws+gBHnPg/VkD4kNDC/0uPhP0ZsPb/iGqY/linoPlgUk75AiOq+VVAvwHtR3z90EAY/QP9fv6ZXy7/3IpK+sEMvv5D2hD48dUK+B1F4vx/Ggz/SJf8+4dTHvzLphD50BR0+/IcmP4Zs6L4gCeG/KX48vU1gIT8036i+PgjuPiqZQD/jogm/LpojPj5O8L6DKSW9DGCpvZguKT71lV+/eMxxP72wMMC4Kqc+99xaPxkgBr4U+qa+UwAgPyZmSr/fpCA/uaGZPuO2QL/MnaE+YgnIv36mAL6a4ie+9faKvr9/jL7q368/JaL1Pm7szj/ITF8/LqEVQA40jb1NPJU+Nh2TvpBIhb/wlQ2+CEWcPk1GFMCLHsU/IPC0PrlhDMBXOTy/RyesvvYAY75YPfI9TjIlPwpWBb0=",
    "lapTime": 72.73333333334726,
    "brainVersion": "2",
    "generations": 398,
    "seed": 3
  },
  {
    "trackId": "zandvoort",
    "genome": "prjTP4fHTD8QOKs+LIUdvYYgPj/Frrw+AuNwPyopLr9Hyhg/BzqYPq2Am74U8q09p9Y8P77FaT/K4lw/A7DpP7sccj6R4yk/Vj9Cv7f3lb7DGRg//v2qPZiV9b+TMyc/QQLgPT+Hob9JoZu+TUu+PmL25D0vNpG/pWtYv0adzT7amQS/kxzzPrrhhj8xhjg/H0C9vkHlAL826B69I7wzvue6vr0EkFg+zfQnv78Z5r4h0E0/IQIcP9XFHb+gpp4/HaePPmShqD4Hdk6/HkIcPeDN5b3RHZ2/I48swAqUE8C6r4Y/mJCjvgAYXj8PrEg9+6qZv1tCED+Iugi/tTHhvhFFqr1ffTM+2w8Fv3bk874siXi+Z9vmvsyVkj4uJTO/fnkmvwPKvD6vmBI/+YWYvk3jsb/HEoA/oqxAv+YugD8KrmW8KWhBvz/hB77U9+s8trRTP/Bk+j5a2o4+TFBEvgzENb9VGpw+038zv5MVuT96OGW/PH4Cv5dxYz+Yv0c/ooIUPyoW7j9tTDa+/0vbvkFPiL24SF4/xiAyP14ys796icm//2Wwv88xLr8CgYG/r0cyv59Z8z/s/MA/CVP5P7/dgb7YxYS+STQPPYkBjb9w8iG/zL0iP6zByb7TVx0+XuTAv0ithb4pEwFA2YRNPixyxL55JZA9o18QvhU+Tr3En5G8lK1yv6bRQD8jz7C8V2eCv50GxL6ZDKU+yexSP4FbJz8avII/VoMYv96Ver8S9hG/z73hPv3xXL/im/o+8jX4vs+2Bz6VNKs+IWiQvU8A1T0uatq/SlXvvqhUCj0RG86+PMD/vuCMgL/Jz6O/4unSvwAre79pPLW+EakNvYWkpD5X+a8/BI3svkidkb4R6cg9+rooP0azqj+IldG+Ygu3PS1pPT3Rm+492w8ov3SQCD+qpea/dXMfPohnx76GkBk+fUCOPyIbGT8qxHW/H7KHvmgoMz8gqcu9vaygPxub1b//EpC+CxdNPtFlPD+sp24/AlKAPw9GtD45qbO+h3P1vQpPCj8Jn8M+oX/hP6CThD+6J1g/lz+ivkzlj74ZOsI8V96Yv94kyL9LVhC/obVjv7iqUT1S/ho/U9SrP6Hwlz/RhrS+vgR5v8k+2z4Xr90+oHbWPSkspr2NGyG/08grv1VhUz92T9a9fLMkPk2wij+7PJI9gjaQvqBUyb4nwTe/eUMwP6uaE79AG1a/Oomsvxbogz91hGE/O1MXPtNqAT9QJ2y/MqExv9Aq7r6s1eC/DIFxPqZvqr+/1Mq/hC9QPvN+qT4UhYq/0DhAvNL8gD75jXQ/tWTKvy51r78gGSe/MpszP+cPlr8SB60+hRDYPinQaD+ncCS/YNjSPmfRLz8bFta9QLmJPf/POj+P10K/U9Qmv7pMej7zD7u+YhW5vDUnSD6BWJE/+M8TQPiQnz/5M5u+t/ljvy/lej4tmey/FwvrvThGID+nkB69PhHyv0s8Pb0qUw3AMWWgPVDh7z+huf49KieiP2gFZD3+/CTAOTerv4Afgz/sQoO/2tgsP5ZdW77waHe+9G+9PHHyiL3NCEu/sr24vRZOHb4q/40/HcfLv7OfnL6xysq+uQmnvABKnr5baw8+/2rdPocpd7/YqZM+lR35PjCjWb6yQdK+gMMSPvIXfL9CfoY96ejBPsiDj787/R8/j8yBvhGYLb9XJbu9km+nv/NScL5pq+A/sWTmPLRyv77EZqE+hKTVPu8Ezj4kjQHA5xyxPZpZy7/04hW9aZphv4hvub5Lq/W9N9JhvvHsBsCk/O++B7gtv0vvTb4=",
    "lapTime": 81.83333333336222,
    "brainVersion": "2",
    "generations": 398,
    "seed": 1
  },
  {
    "trackId": "cota",
    "genome": "0M+dPi0WRL5dZZs/bC0OP7ApUb8fNnc/CESSvp4Jlj6sdpG/hs6pPorflr/kNwM/j2ZAv5ln+r4Jns07L7HhP1rEej4hhOO/tO1jv0V7Mj+OHKe+CxTovif2kL+hcZo+Lzm6urW84j1kHSq9jUDHvxnIjb6Mwde/b3K0PxuIhz6QWps99k+Kv0TLg7/rkUO/1TKZPsRKuD/3GiW/ZAuhP8Ub/b+BUxU/7hfAv8dJib62Dro//m9EvzoZp76Utag/Zdopv6eBzj8Hax4+ZIZbv3VXb74oFwS/4PXNvytg1b60bK4+emYhvzATQ7/Bqb2+TdUtQNgSR74tLcu9/TL9PlLop7+WlUa/DMqyPgtfSb9Lrhk/QRnSvgOvW71QkKA8TYFIPq7+cD44lzZAsYFHP42g2r9hcIE/QVxvvvfeVD2vnp2/jiyHvuw9k7+Z472/UXIDP2pJFT+VjOa+qnM2vl658L32Wkq/FbuEP6pF5DsLlTy9Me6bPnmziT/AzxE/sA2uvQuePr7g44A/vKDKv9jBqz9xGay+E6WzP2FYib8bjKy/MClFvqfmJD7i24G9V906vwXMhr69OhC/RKJRP9QbXT/rMws+oaX8PhBHXD9s3Za9+TgTv1bBFj8bgpE+y4yOvmrIvT2I71Y+cV2APkFTgb8mJq6/vE8bPgk9Lr9MXOC+CyoVv2jowj4WpHk/rTIkP03tqb7hzEo/8UanvzYW5z4he/o+KIANv5vC+b1Zqn2/OxXVPvyja772sD2/pI0Lv/cdVL+wd3u/T62gvzGxYD7GU+k92dxqP2eTzr9AQg9AK7QIP4K2Gz/wwOq9khvZv/zMtz+ihyk8gE7CP3yPDT3h4B2+17ilv79zcr93ORw/6etQP2mdoz+c23A+sG9qP7F4Ar/6SCa/aT25P8+vfD+wXze/iZjzvE+0pD4Y2UY/N+4AP+nM+r855irA+ls9wEDLi7/CcO++AANeP6fuxz7zdAS/rFioPwrnXz1AkGO9fHoGPsQ0G7674nk/ObA5PiUaBb6VKFM+6B++PqMEcj7vVzo/iSOav9+v1b7YOgm/az8VwIXQFT9u8pU+5bRaPzG3jj9hIag/rXyLPSD41z7TsgO/V8FzP1btyL1/8oQ/b/SEPgKftr5vpeE9P0d0Pwz//b14g2m/udvovsFYCT/1goe/flwcv4Zkxr5aP5i+KhrPvmheVsBPWuq/GbMLv0Issr9fMP6+gTigPpoUkT90tYY/wmx+Pl8xwr/OO4c+8cuPPpjmu75+5bI9Da85PyNDmb/jYWQ+TTTfvh1YRL1IbF2+fgYWPyQFwj4rkTa8sKIxPuC53z7alQ4/uHAHPowKqz6ehiA+0a+QvS07077KVkE/VyW3v3iKnD0sF02/0eIyv0NUhj76YVC/wZmgPyNu0D10eAk/IGgtPEgK4D84Rbk+up+lv777sj/3CAc/XieEPb47TD/nSsK/SiXOP2Qajz9Zwd0+iO1ZPfyUPL9+rAq9TlmBv054CT9MCFS+TqQjQIjEI7+a8hg/v96JPw/RNb8NG0S/gs+WPZYNBb/QeVE/vmQdv3UyfL58KRO+fXI2PlqRKL+D1hy+2AOWPjGnr7/VPBS9ELavv7kQMT+721Y+iwWkPkHIPL2TnYU/e125PrdzoT6Et4Q+rcsOv5Ldyj69M8o9/s9zvxNR4Ty5LJE/NVsev84KC7+XNuY+hDi+P9QIhb4iAGa/I3WBP6yz475iU/S+HFxWPxHjq7+uAN0+a8AmP6vnDMA1qzC+1ohHv9upCj8PpOY95F1Lvqsnkj4=",
    "lapTime": 112.55000000007868,
    "brainVersion": "2",
    "generations": 397,
    "seed": 3
  },
  {
    "trackId": "barcelona",
    "genome": "9njBP6y7KT8QjpO/UNgvv6tgmL+3RwDAE0tNvlO66z53SS6/Y49zvzUIlz+QdZQ/Wty1Pj1/lD3Wd4S+538FPPD0uz/ztwM/RQmOP9NQxD6IrUw+50qdP9CKbD+0p70+BCTLPFl0mr4bcGq//5NwP4N06D2H0xA+sScvP91dEjvrilG/kHM8v/mRD78ZA9c/6xCXP59MKj8sIIg/z95Pv3ehSL71cj6/Hklav7rwiT/HLDU/QmPyvWLh3r7l62q+D5e5P9R8iT2v/yG/y5nAP7UpNT/aPOc8VKtcv6Owwr9xvpO/OuYcPyUq+T2Y3li/w+swP8rcyT/ofW+/7/xKv/pA1D7+wri+UZ5LPxTgO7+WY/k+pwA6v6Qucr5hQCG8ZfwGvzIqHj896IW+Au4FwJ929r5Cc4G/Xqczvwa6+r643eW/C2RhP7/LTz7kwbu/m5CFPqPxfr6lsb0+AU8jv5bPV7/lb8g8+eLPvSP2WL5WF/k/Nb7FPjKJ0L5+q4A+inTCP0hw/T77d1y/QiiHvk1+ML8y8QXA3eAuv0q4P7+0GQU+/9xAP+CN+D76d8q+jzj5vk2FEcCfcBu/tbsUPtP0vT44J2y/+zaEvlH2Zb+KdF6/bLNiv8MLCL9ZXS8/gNBWPc2fDT+cC98+QnM2P3W4JD+vx/++VW+Rv0KVk7/mTNY/pcGFvgQ8Ur/wLVM/ogytPzZKOD+QF+s+dgPmPXvnjD+0aBO/pbYUQD8ROb8ur1a+IQF/Pxr31r6ZbBc+77jdvvAU/L4pHMY/n+EUPwEi1b4v+4g/5QjzvnyDy76In3G9q4HFv0DPHsAAbUc/egXsPqYP/D/363M/39Wnv7+oBT/eHEM/H6PcPlIBMr/1MGk+6ks5voe5jr8pOz++RMm9vuPUV74uYb8/MbBfv9SEgT7SIzC/KZa5vusyvL8w1Bm/hT+IPkDrxb+AIAm8iKtwvranQL/NTMG+Wo6Jv8X/WrwjXgO+zpmEvsGht7/x00y+0T1IP9MYYT9sXGW+X5ZIv+f9AD4eD+i93Oywv1ZV8b+LRrY+2PHcOkHgxL8GEc+/hQeiP+y46z3aKNe+gXDOv6/OmL43k+S+64+GvqYEdr9D9tg/0Qs9vRZaDj8lNrG/fiJ1P2NQ4L3V/Sa/gXL+PpzXBsAsfXi/N3FxPopnP7/aCzY+6+k6P7YCHb/Yex295bSXP6CDDj/bCGE/ztbvPI7boT1cy5S/+Ew1PtiX6L/3MkS+eVUYv5haAr8L1Lm8kzP0vdz0oj6hq5M/l6YbPytLh772vP2+9VKKPe1aET2c/Gq/adGAPwtYcz9z4iu/L5HyPSBlMb+RB9I+hViov07igT8yhpS+uojjPlImpr6kM6S+J2MCv/5Jrr/1Cia+eIw2P/6Y1r5PUgo9U2dfPjgSRD/qE/w+uVXbvl2gej9RWnE/rybhPn93pr/4tx8/n+Biv3wxmb/rd0+/AEFKv0+qrr/KxsA+3taqPkT5CcCZtBy/w2QZvmgPvj05MF6/2wZqPwQbp7+tY9k+QulaP1PyEb91+i3ApfMmP0gCqD4HxhK9ewEMPe8gk7+VjIM/BmeaP1+GFj8ZVBG/QGTLv1+rQz6LwKO/Ak/GPgOoH7+TYKq8Oz6bv6homz9DraW8uETnvyAUvL8VG86+zQAMPh5ynL9Opoy/UvvsPyIvBEDiwmM/DnuNP274XT9FUu2+dZpyvhjFkz06o58+2gPuv5JkJb+5JpO/5DyHv0a8GT858wk+k3W9vmBh9T42fAfA3U4MPQUeNz9Bnh4/qIICQHgCqjw=",
    "lapTime": 83.51666666669867,
    "brainVersion": "2",
    "generations": 393,
    "seed": 2
  },
  {
    "trackId": "hungaroring",
    "genome": "rz0DP1o5oD+VZGE/g5IOv+Phk7+FvO+/ZXi2Pw88lT8GZ3G/PHfNu8Wfyz7GXUQ/ATgIvpssKD7MJwc/PdqlPzfXID67m6O/NoMJvbw9xD4ZOYi8tv3UvsL5tT51Z6g/pgA7v8hX1j8yRYM+e27xv7qZ+b9vdcm/mQV9v0AssD9KIm8/iwPuPx8oCMA468G/RF3hPrS0mT9isTy/B77LPhI8F7/pET2/EK1evsXBXr72YdY9u+sgvwjsuL6Nfh5ALgHjvvgNir18pgO/mLiiv0x6jL67j96/w9uSvykJZ79Jcho/gDCEv4CDUj8dU6M+ftzXvP2SdD7/RjS9aW2oPe1gg7zc9Ii8fOoevy9HbT+356S++WXDPr/iur+R1aQ+A5ERv7tMUD9stWK/Uud6vxKoJL9QfCk/4OXsvkpPh7/yb+O/LAefPdFFuDyMnBDAinFQvy6RDb/U6+C+UaOpvyyWJb5GEE2/ZVybP14Y8764Yim/eu0ZP7kqrj+uUtC+h7ApP0qJFr12uCO/bctuvi/kAr7ue1y+nhusP89hNz+s78i+j2ojvtUORz/4ezS/c6quv65qVL9h5ok/LhcSQFJyhD+Yea0/CXDaPjz7pL9pefu+k+BGP0VqwT9OjZS/PJYaP0AT+L4lUbM/P6kKP35ZU79oFwu/0E1kv6zCz7+WZHW+f+QFPziU774JjUO+mQ4Kv/4chb9EoJA+zbA/vhbBUL8r9H8/sIGdv3Rkc79olQLAQmYDPZPnwz5aJLa9ttkCPyPwMryiGIu/AQyvPv8tNr//gVI/4FLkP8oi37+2d04/NZ/GPyP8ar9sax2+HIZrPVkXUD67D1s/QduSP7iL2r3bpIU/aGXNvw2FIb/aPsY/JM6fPYAkYT9PEBE+QUUgP/O2rb/IjIq9lNCwPvGtCL7suP0+27waPuxbDED9oWI/4ihOPve227+HyCzAPS4JwBqour9TSMY/P4LEP2i9Lz+3HYO/uMVbP0M1/L6SPpe+n07Bvggsfr/oW/w+ykaOP06CAz9F9Qu+2/6uPizaUD7P7Ug+0v/lv1J19T6ANWK+PAm3v/zNaD+FU50/KU6wP00bXT8iHyE+0lwhPQ3trD7ujdO+0m6bPmA7G7/o/bQ+LGL9vXUgJL58ZCM+HNrrPmB0Jb/cLT+9SDmDP+zrID92AJW/HSwnv/C18b6yCBu/bcgHv478gL/bD9a//zK+PwinHr9cvjc/xFesP02gnj9sC+w/ATgvPoLrKcAqnpg+IkMXP4bnDr/eq1C9YKdgP/3zf789gR4/SoMiv385K7/VX0A+u8/KvniXp78HiIs+RTFwPjTzgT37Hey8dRehPOsJKD3ZDZK//TM8vrAb1r+Lf8+/S723vgTOwz7qhaO/uiT4PrFmNT4qqXs/Qkk6P8cLCr+RB3C+m7kVPw7SEb4QQyY/YB4Lv30Khz962PG8YGzKPWhalL/4L3k+AL5av1+gkT2eSIA/n8A9P2VWsT+wGHM/HU9Avc2bRD8eVzc/dZSBvXL/nL/MIaa+oKkGPw6+mj7ChRO/Iob/Ph91NL0vpnM/mWUxvwd/1z5bV0M/f95jvx5ldj+cZcQ9BEqPv29/4T2LqzE/w7hPv2rhIj9Px+0+kgaPPqzGkL/qwBu9OYwdv2Itnr/FoS8/CGQrvxL77D/W6SE/helTP41E8T0zKGE/er2kvXkRez7AsJU+Fbg5QHbBVL6rNlM/AJXjv/9r6j080eW+HSinPhBLGL/OhTg+TyL5PnM97r/xXmI/uU6ovVK6ib1DAb4/cuAbv19vI78=",
    "lapTime": 91.10000000004382,
    "brainVersion": "2",
    "generations": 395,
    "seed": 3
  },
  {
    "trackId": "imola",
    "genome": "76uLPspns77kv5O/f/OCPq/g1D9c10e+POCKPuSKtLzawog/lvuEvtEylr4m9D6/zwrtvRFTQb+7ujw/O8CMPksAAL9R3ls/Q8VkvkeOvj6ghfo+4+OuPgOQlL/TuYY+0DiNPjtxbb/+0zo/uyYUP28UrL6qev2/QPibv/YM1j58Z4O+5jlcP61nLz9w/9k/XtHYPqFy0b8v+fa9j4nSPvRNWL1iVU0/FiQ/vG8DF78jBQA+I0vMPkSKZj/S57q+JvaXPysA6T5vuwG9MuMFwOdYgb/eGWu/ZTbAvikr5L5YHRtAS5jgvbHZED/E67g+5Gjtvk/JiD1ZoM8/o8BRv+e1kj6v8w8/UCnTv0EhLT6qrZC/oSiDvmSduT5YCAK/D4cPP6avXb4uJYm/c4b+PZ07lL6TvJw/8fvtvtE5Oj7Ehta/Lgx9v9Fsjb6dLs++tuLDPYLn0j5g/Tw/OCCDvty7VbwV1ve9a4hCvy9x1D4ZxUq/evJwP/W0I7+Rn4w/RMTpP6Zx3L7rY1m/idMEPyJjij0pFrY/gxx1vx2V5r7HEu+/Topxve+dlj5YEEA/mgFkvytG+z4mS/e+wXaTPmixmj73EPq+Flk4PxsiIb+4LpM+SmGDvaqOjz+iJTE+Hc3WPprRTb/Gzly/ji17P+c3Eb/tSYQ/pbemP1Ut6j6yqrE/OMOfP9Qy5L3LR6s+13Kavc/sXj7twpy/MDdDPRYeub10D7e+lCYtvaNe6judYwC+sAHBPJunT743l2o/PcnmPmIuPr7WwOA/KAjMPWfcsT0Z14M+tU5TPW2uSzvpcwy/V5g7P6/SRb/jVNO9HT5tvxZiEr8zRy6+ZbbCPpk9hD+sSVY/IIv2PhxDP7+Lohe/wOGBP0sKIz+WZzw/MK6fP4ZM5T2oZ1o+OULHvTBoH77NrLy+4cFwvv/ySj7qPvS9NyxVP0BmLT5OtT2/Y0CCv1AmUz4emjm+Nz66v15oyL+F31i/7/wuv+Ttmj7VbBc/disZPyXM1j8/RZi+Lw2PP4DooD99Rno/FhbRvX4NxT+yi52/btwmPrCCSD+ZRtQ9Tj2gvxv1nr+RTge/EuYFPzPWNT8SGAG/a4i+PsLPWr/lV2Y/RKp+v+wgo74w7Va8I7CFPxnuErvH7I8/Q77BvwZpir/IS5U/NNyAv9wvqj4rTJ++u0LFv4nteb/L1we+1Xluvl/ytb9cnyS/JPmrv8eiOb0uAFU+eSczPzD7QT9BopW9jcQkP67Cxb8HMIo/DHWQPrnRNr9mV3i/Sx2/PlwGhzy0bfc+uxtdO64Y7D7VhwW9gWUkPwsfX78PVYK/u9NlP1XrFD9svza+dlWdv0bXIj+19xs/aJeCPxF/uj+j+QI/Dcsnv55cAD8LdXe/xc7wvhaqKb82V8w+3e+cPgNRAj9w57i/2i4Iv2FWaT0BExG/9F3uvv8HFD+x1wW/jgHUP5nVoT+ZLS+/87T6vqJz4z+3TL+/IExgPhY7ID+UDqO/Z1+Zv/7EOj70C/y/nIJlv6gHML/jWey/JHegvpourLyOyB8/VeDNPY1L975Tn4G8BwJjPvspHD8gJyE/M50RvhbDYD9g1/S9shGlPwHxmL6ZdpE+J7/1vvcLPb/n1Qi9xg7Bv80piL3qZ0i/1o+Sv+UxwL5RRB/AsHa7PnAZPb82l9Y/y0SCvyM9QT+jG1Y+xBzevu4Ujb2c4fe985TzP/w/ij9BTC0/O43GP9eVp79ZOpa/l9GcPiQS7b9GsC0/4amtvjElr7+ygDU+oKqZPn/2ij831A1Az8QhPi2RX78=",
    "lapTime": 87.90000000003866,
    "brainVersion": "2",
    "generations": 368,
    "seed": 1
  },
  {
    "trackId": "bahrain",
    "genome": "PB/9PjDk1T+4utg+QS4DP0dBTj/XFwK/149Uv1/VaL8K9GE++IsOvyQ5Yj6t3wPATYRxvwAglT6v3rQ/lvLDP001oj/cqKA/qzy+vjSeiT8UpBc+1apMPy6Fyr9cubi/nOYMPyMrD76MoRu/WcqqP4kkyr9Aj2W/1fFev/phML/lfz2/vzrgPnNI0L2QF58+DNgPPihhXD6mzo2/pUMoPtVegj+csF8/Db8VwKQrWL/maZo94Qj6vQocuD7yUNU/MY/yP4o5l73UtwS/jP3WvwbRhb+xPaa8fVTGvx1uRr8uvIg99qG5PxHDjD9Rfsm+6FG+v0MXgj4s2Ic+Bgi+vg6I5b5PiMM+zCLMv+tEmz6E5fK+bPlsvoFjTr9McJa/SJjCvioKsL7CZhA/N4dwPqJb175vZeU/txUYPyYtXj8qNtQ6QWclP2YSGD803lU/mXYCPzJbCb8I2Pi/7eWhPj7DlT/hzwW/zmz2Pj9MAkCQOeC/4It5P0l3sj9xlx8/wc3RP4HE5z6qrB6/5YsZwFWUgz8JqVo+8yCFvx44xr9aDeq/dUNwvv5yaj+C+CA/3qYTvyigPr8f1RI/JyHTP3AF3D3sWQm/ryfgPvWrdL/xYuG9pzAcP2b3Pb//ezW/MDpEP1ptKL4WDrU/9UzQP3+mRr5Llqw+qzLmPfCRij/u6Y2/M3EKPxKXZz4iAos/AAONP5uYmbwMYEQ/pC3pPuciPj/kX9A/dhMnv+HRlb9+pMS/GKLTP1iNVz8+L6U/KGg+vi9hzj47drU/JY9IvuIJ0z3H9Zy/UtNBv5M0lT/RIdA/ZbCqvgJY8L+2Xs89FEOJv8AyhL7bBzo/mDkwP0SsPj/bn6c+gK2bv7fKx74yJJS/3wrOPjxoDT+oiuK+328yP0Ypyj1Po7W9jIwEPfbnvj6wr9u/Vg4oPfzIB0CxlV+/65WLvj1tYT6Az7S/sn2/P4kpA7/H/ge+GF7ovqV7XL+Y75g+VzvTvm7CB7+mQpU/RvK7P7CF4D+USri+ZBWKP3EVKUCbWbA/mSAhP8bfFr8UylS/b2s5P3HWmD99aze/PZUvPmyXzDtrbwq/gXaOv2Bg/L5zhDS+bk0Kv6aGhz+OEkc/PegLv6M+TD/COkw/8tdpvWXJUL4be6K9UYh6P2u/Kb6q0oo/YV6vPjFEZD/c7dm+vN/lvQ+y0r/llhe/NrPYvsiOcb+9kqq/f4Q9v6JoVT49ZgFAaLf/PmRmjj4sQ0w/iMYVP2kP5L5MFJA+jd2GP4ZYab/RKOK9sDwJP+1QHb/h1O+/615Ov2H1wL3U4og/NdVmv7ttUb9a/jI+hqHZP9vE9L5/THm9kx2Jv0/flD8Egvs+2NK9Pslk6z/4IiS/KqKPPCa1Hj/Toy7AGTu4v1Qlwrye3D6/3iQNvkX5yb9qvIO/hLzRP3fRiL/wmKC+TW7MPqTXnz+kaqy/qWy/PzmBijxYO1O/h5devxtjBr+pxQLAlC1UP5SCNkBVCTI/EMcmP8jdNL/GtE2/PanTv3V0kr5GmCO/zH2FP/0uYb4M5we/yGisv236lT/rRqW/Qn18P/uafb7F0vi+4Jkpvjhn3T4ba98/1rGjP9PSib54shs9dJKAv4MsnL5XKy4/EeHMveTtxr63q2m+6iYrPzO3rj41rg8/pSGUPYPxt78kDaM/H8lVPlDUmz8EPYI+lyq6v6ozAr/YL6W+2T1RvoHGnT9eaMg/pEQCvTv+Pb/5Tpy/DecgP6Cfn78k43g/fvrtvlJhpLz/NQK/QPeqP9WGgr01F+09CQ4Xv5QFE78=",
    "lapTime": 98.83333333339044,
    "brainVersion": "2",
    "generations": 376,
    "seed": 1
  }
];

/** The champion of a circuit, or the universal driver for UNIVERSAL_ID; undefined if none ships. */
export function championFor(trackId: string): ChampionEntry | undefined {
  return CHAMPIONS.find((entry) => entry.trackId === trackId);
}
